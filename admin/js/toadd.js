// "ממתינים להוספה" (אישורים ← קטלוג ← להוספה): הצעות קטלוג שאושרו ועוד לא נוספו לאתר.
// לכל מוצר: מצב ("מחכה לתמונה" או "מוכן"), הפרומפט ל-ChatGPT, "העתק", והעלאת תמונה לדלי הפרטי.
// הנתונים מ-admin_to_add(). את ההוספה לאתר עושים בשיחה עם Claude ("תוסיף את המוצרים המאושרים").
import { uploadImage, signedImageUrl, rpc } from "./api.js?v=2";
import { toast, errorText, reloadScreen } from "./actions.js?v=7";
import { categoryPicker } from "./category-picker.js?v=10";
import { h, icon, whenIL } from "./ui.js?v=1";
import { isViewer } from "./role.js?v=1";
import { imagePrompt, allImagesPrompt, promptsMarkdown, makeZip, refFileName, refSearchUrl, tivTaamUrl, REF_SOURCE } from "./graphic-prompts.js?v=6";

const MAX_BYTES = 2 * 1024 * 1024;
const MIN_SIDE = 1024;
const GOOD_SCORE = 90;

function downloadBlob(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const a = h("a", { href: url, download: fileName, class: "adm-sr" });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // גיבוי לדפדפן בלי הרשאת לוח
    const ta = h("textarea", { class: "adm-sr", "aria-hidden": "true" });
    ta.value = text;
    document.body.append(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    ta.remove();
    return ok;
  }
}

// בדיקה לפני העלאה. מחזירה הודעת שגיאה, או null אם התמונה תקינה
export async function checkImage(file) {
  if (file.size > MAX_BYTES) return `התמונה גדולה מדי (${(file.size / 1024 / 1024).toFixed(1)}MB). המקסימום 2MB.`;
  const head = new Uint8Array(await file.slice(0, 3).arrayBuffer());
  if (head[0] !== 0xff || head[1] !== 0xd8 || head[2] !== 0xff) return "זה לא קובץ JPG. צריך תמונה בפורמט JPG.";
  let w = 0;
  let hgt = 0;
  try {
    const bmp = await createImageBitmap(file);
    w = bmp.width;
    hgt = bmp.height;
    bmp.close();
  } catch {
    return "לא הצלחתי לפתוח את התמונה. נסה קובץ אחר.";
  }
  if (w !== hgt) return `התמונה לא ריבועית (${w} על ${hgt}). צריך 1:1.`;
  if (w < MIN_SIDE) return `התמונה קטנה מדי (${w} על ${hgt}). צריך לפחות ${MIN_SIDE} על ${MIN_SIDE}.`;
  return null;
}

// אין תמונת ייחוס: "none" = חיפשו בכל האתרים ולא נמצאה. ריק = עוד לא חיפשו (החיפוש רץ כל 5 דקות)
const noRefText = (item) => (item.ref_source === "none" ? "לא נמצאה באף אתר" : "ממתין לחיפוש");

// תמונת הייחוס של האריזה (מיילסטון 29): ממוזערת, עם המקור וחיפוש בגוגל לבדיקה ידנית
function refBox(item, title) {
  const search = h("a", { href: refSearchUrl(item), target: "_blank", rel: "noopener noreferrer" }, "חיפוש בגוגל");
  const tiv = h("a", { href: tivTaamUrl(item), target: "_blank", rel: "noopener noreferrer" }, "בטיב טעם");
  if (!item.ref_image_url) {
    return h("p", { class: "adm-acard__line adm-toadd__ref" }, `תמונת ייחוס: ${noRefText(item)} · `, search, " · ", tiv);
  }
  return h(
    "p",
    { class: "adm-acard__line adm-toadd__ref" },
    h("a", { href: item.ref_image_url, target: "_blank", rel: "noopener noreferrer" },
      h("img", { src: item.ref_image_url, alt: `תמונת ייחוס: ${title}`, width: 48, height: 48, loading: "lazy", referrerpolicy: "no-referrer" })),
    ` תמונת ייחוס (${REF_SOURCE[item.ref_source] || "מהרשת"}), רק לפרומפט · `,
    search,
    " · ",
    tiv,
  );
}

// מוצר "מוכן" עם תמונה שהועלתה ידנית, או תמונה אוטומטית (מיילסטון 33) שיוני אישר
export const isReady = (item) => !!item.has_image && item.img_status !== "hold" && (item.img_source === "upload" || item.img_status === "approved");
// תמונה בדלי שלא אושרה (נוצרה אוטומטית, או הגיעה בלי רישום) מחכה להחלטה. "צור מחדש" כבר הוחלט
const needsReview = (item) => !!item.has_image && !isReady(item) && item.img_status !== "regen" && item.img_status !== "hold";

function stateTag(item) {
  if (isReady(item)) return h("span", { class: "adm-tag adm-tag--ok" }, "✓ מוכן. בקש מ-Claude להוסיף");
  if (needsReview(item)) return h("span", { class: "adm-tag adm-tag--warning" }, "ממתין לאישור שלך");
  if (item.img_status === "regen") return h("span", { class: "adm-tag adm-tag--warning" }, "ייווצר מחדש בריצה הבאה");
  if (item.img_status === "hold") return h("span", { class: "adm-tag adm-tag--warning" }, `שמור לטיפול בהמשך${item.img_note ? `: ${item.img_note}` : ""}`);
  return h("span", { class: "adm-tag adm-tag--warning" }, "מחכה לתמונה");
}

// כרטיס שטופל יורד לסוף הרשימה, והבא בתור נשאר באותו מקום על המסך (בלי לגלול)
function moveToEnd(card) {
  const list = card.parentElement;
  const next = card.nextElementSibling;
  if (!list || !next) return;
  const top = card.getBoundingClientRect().top;
  list.append(card);
  window.scrollBy(0, next.getBoundingClientRect().top - top);
}

// ציון ההתאמה האוטומטי הוא מסנן בלבד. ההחלטה תמיד של יוני
function scoreTag(item) {
  if (item.img_score == null) return null;
  const level = item.img_score >= 85 ? "ok" : item.img_score >= 65 ? "warning" : "error";
  return h("span", { class: `adm-tag adm-tag--${level}` }, `התאמה אוטומטית: ${item.img_score} מתוך 100`);
}

// ביצים בלי שם משק בשם (ביצים רגילות L, ביצי חופש M): מסומנות, כדי להשלים את שם המשק מהאריזה
const EGG_GENERIC = /^(ביצים|ביצי|ביצת|רגילות|רגילה|חופש|אורגניות|אורגני|אומגה|גדולות|בינוניות|קטנות|טריות|מארז|תריסר|יחידות|גודל|ללא|כלוב|מגודלות|חופשי|בר|קיימא|XL|L|M|S|יח|מס|3|[0-9]+|[-,.]|ו)$/;
function eggMissingFarm(name) {
  const words = String(name || "").replace(/["'״׳()]/g, " ").split(/[\s/-]+/).filter(Boolean);
  if (!words.length || !/^ביצ/.test(words[0])) return false;
  return words.every((w) => EGG_GENERIC.test(w));
}

function toAddCard(item, onChange) {
  const titleOf = () => `${item.name}${item.size ? ` ${item.size}` : ""}`;
  let title = titleOf();
  const imgBox = h("div", { class: "adm-acard__img" }, icon("basket", "adm-icon"));
  const tagBox = h("p", { class: "adm-acard__line" }, stateTag(item));
  const fileInput = h("input", { type: "file", accept: "image/jpeg,.jpg,.jpeg", class: "adm-sr", tabindex: "-1", "aria-hidden": "true", disabled: isViewer() });
  const uploadBtn = h("button", { type: "button", class: "cw-btn cw-btn--primary" }, item.has_image ? "החלף תמונה" : "העלה תמונה");
  uploadBtn.hidden = isViewer();
  const msg = h("p", { class: "adm-toadd__msg", role: "status", "aria-live": "polite" });
  // הפרומפט של המוצר הזה בלבד, להדבקה ב-ChatGPT
  const promptBtn = h("button", { type: "button", class: "cw-btn cw-btn--secondary", "aria-label": `העתק פרומפט: ${title}` }, "העתק פרומפט");
  promptBtn.addEventListener("click", async () => {
    const ok = await copyText(imagePrompt(item));
    toast(ok ? `הפרומפט של ${title} הועתק. הדבק אותו ב-ChatGPT.` : "לא הצלחתי להעתיק. נסה שוב.", { error: !ok });
  });

  // השוואה: תמונת הרשת מול התמונה שנוצרה (מיילסטון 33)
  const genImg = h("img", { alt: `התמונה שנוצרה: ${title}`, class: "adm-cmp__img" });
  const genLink = h("a", { target: "_blank", rel: "noopener noreferrer", title: "פתיחה בגודל מלא" }, genImg);
  const compare = h(
    "div",
    { class: "adm-cmp", hidden: !needsReview(item) },
    h("figure", { class: "adm-cmp__fig" },
      item.ref_image_url
        ? h("a", { href: item.ref_image_url, target: "_blank", rel: "noopener noreferrer", title: "פתיחה בגודל מלא" },
            h("img", { src: item.ref_image_url, alt: `תמונת הרשת: ${title}`, class: "adm-cmp__img", referrerpolicy: "no-referrer" }))
        : h("p", { class: "adm-muted" }, `תמונת רשת: ${noRefText(item)}`),
      h("figcaption", {}, `תמונת הרשת (${REF_SOURCE[item.ref_source] || "מהרשת"})`)),
    h("figure", { class: "adm-cmp__fig" }, genLink, h("figcaption", {}, "התמונה שנוצרה")),
  );
  const diffs = Array.isArray(item.img_diffs) && item.img_diffs.length
    ? h("ul", { class: "adm-cmp__diffs" }, item.img_diffs.slice(0, 6).map((d) => h("li", {}, String(d))))
    : null;
  const approveBtn = h("button", { type: "button", class: "cw-btn cw-btn--primary" }, "אשר תמונה");
  const regenBtn = h("button", { type: "button", class: "cw-btn cw-btn--secondary" }, "צור מחדש");
  const holdBtn = h("button", { type: "button", class: "cw-btn cw-btn--secondary" }, "השאר לטיפול בהמשך");
  const reviewBox = h("div", { class: "adm-toadd__actions adm-cmp__actions", hidden: isViewer() || !needsReview(item) }, approveBtn, regenBtn, holdBtn);
  // תמונה שנשמרה לטיפול בהמשך: לא נוצרת מחדש ולא עולה לאתר, עד שמחזירים אותה לבדיקה
  const returnBtn = h("button", { type: "button", class: "cw-btn cw-btn--secondary" }, "החזר לבדיקה");
  const holdBox = h("div", { class: "adm-toadd__actions", hidden: isViewer() || item.img_status !== "hold" }, returnBtn);
  const decide = async (decision, note) => {
    approveBtn.disabled = regenBtn.disabled = holdBtn.disabled = true;
    try {
      await rpc("admin_image_decide", { p_id: item.id, p_decision: decision, p_note: note || null });
      const list = card.parentElement;
      const next = card.nextElementSibling;
      const undo = () => undoDecision(list, next);
      if (decision === "approve") {
        item.img_status = "approved";
        compare.hidden = true;
        reviewBox.hidden = true;
        card.classList.remove("adm-acard--review");
        toast(`${title}: התמונה אושרה. המוצר מוכן להוספה.`, { undo, undoLabel: "בטל אישור" });
      } else if (decision === "hold") {
        item.img_status = "hold";
        item.img_note = (note || "").trim().slice(0, 300) || null;
        compare.hidden = true;
        reviewBox.hidden = true;
        holdBox.hidden = isViewer();
        card.classList.remove("adm-acard--review");
        toast(`${title}: נשמר לטיפול בהמשך. לא ייווצר מחדש ולא יעלה לאתר.`, { undo });
      } else {
        item.img_status = "regen";
        compare.hidden = true;
        reviewBox.hidden = true;
        card.classList.remove("adm-acard--review");
        toast(`${title}: ייווצר מחדש בריצה הבאה של הגרפיקאי.`, { undo });
      }
      tagBox.replaceChildren(stateTag(item));
      moveToEnd(card);
      onChange();
    } catch (e) {
      msg.className = "adm-toadd__msg adm-error";
      msg.textContent = `הפעולה נכשלה: ${errorText(e)}`;
    } finally {
      approveBtn.disabled = regenBtn.disabled = holdBtn.disabled = false;
    }
  };
  // "בטל" בהודעה: המוצר חוזר להמתנה לאישור, והכרטיס חוזר למקומו
  const undoDecision = async (list, next) => {
    try {
      await rpc("admin_image_decide", { p_id: item.id, p_decision: "undo" });
    } catch (e) {
      toast(`הביטול נכשל: ${errorText(e)}`, { error: true });
      return;
    }
    item.img_status = "pending";
    item.img_note = null;
    compare.hidden = false;
    reviewBox.hidden = false;
    holdBox.hidden = true;
    card.classList.add("adm-acard--review");
    tagBox.replaceChildren(stateTag(item));
    if (list) list.insertBefore(card, next && next.parentElement === list ? next : null);
    card.scrollIntoView({ block: "start" });
    onChange();
    toast(`${title}: בוטל. התמונה מחכה שוב לאישור שלך.`);
  };
  approveBtn.addEventListener("click", () => decide("approve"));
  holdBtn.addEventListener("click", () => {
    const note = prompt("למה להשאיר לטיפול בהמשך? (אפשר להשאיר ריק)", "");
    if (note === null) return;
    decide("hold", note);
  });
  returnBtn.addEventListener("click", async () => {
    returnBtn.disabled = true;
    await undoDecision(null, null);
    returnBtn.disabled = false;
  });
  regenBtn.addEventListener("click", () => {
    const note = prompt("מה לתקן בתמונה? (אפשר להשאיר ריק)", "");
    if (note === null) return;
    decide("regen", note);
  });

  const showImage = async () => {
    let url = null;
    try {
      url = await signedImageUrl(item.barcode);
    } catch {
      url = null;
    }
    if (!url) {
      // בכרטיס השוואה הממוזערת מוסתרת, ולכן מראים הודעה במקום ריבוע ריק
      if (genLink.isConnected) genLink.replaceWith(h("p", { class: "adm-muted" }, "לא הצלחתי לטעון את התמונה שנוצרה. רענן את הדף."));
      return;
    }
    imgBox.replaceChildren(h("img", { src: url, alt: `התמונה: ${title}`, width: 64, height: 64 }));
    genImg.src = url;
    genLink.href = url;
  };
  // הרבה כרטיסים: כתובת התמונה נטענת רק כשהכרטיס מתקרב למסך
  const lazy = new IntersectionObserver((entries, obs) => {
    if (entries.some((e) => e.isIntersecting)) {
      obs.disconnect();
      showImage();
    }
  }, { rootMargin: "400px" });
  uploadBtn.addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", async () => {
    const file = fileInput.files?.[0];
    fileInput.value = "";
    if (!file) return;
    msg.className = "adm-toadd__msg";
    msg.textContent = "";
    const problem = await checkImage(file);
    if (problem) {
      msg.className = "adm-toadd__msg adm-error";
      msg.textContent = `${problem} התמונה לא הועלתה.`;
      return;
    }
    const base = file.name.replace(/\.(jpe?g)$/i, "");
    if (base !== item.barcode && !confirm(`שם הקובץ (${file.name}) לא הברקוד של ${title} (${item.barcode}.jpg). להעלות בכל זאת?`)) return;
    uploadBtn.disabled = true;
    uploadBtn.setAttribute("aria-busy", "true");
    msg.textContent = "מעלה…";
    let uploaded = false;
    try {
      await uploadImage(item.barcode, file);
      uploaded = true;
      await rpc("admin_image_decide", { p_id: item.id, p_decision: "upload" });
      item.has_image = true;
      item.img_source = "upload";
      item.img_status = "approved";
      compare.hidden = true;
      reviewBox.hidden = true;
      card.classList.remove("adm-acard--review");
      tagBox.replaceChildren(stateTag(item));
      uploadBtn.textContent = "החלף תמונה";
      msg.textContent = "";
      toast(`התמונה של ${title} הועלתה. המוצר מוכן להוספה.`);
      showImage();
      moveToEnd(card);
      onChange();
    } catch (e) {
      msg.className = "adm-toadd__msg adm-error";
      msg.textContent = uploaded ? `התמונה הועלתה, אבל המצב לא נשמר (${errorText(e)}). רענן את הדף ולחץ "אשר תמונה".` : `ההעלאה נכשלה: ${errorText(e)}`;
    } finally {
      uploadBtn.disabled = false;
      uploadBtn.removeAttribute("aria-busy");
    }
  });

  const catPicker = categoryPicker({ item });
  // תיקון שם המוצר: נשמר מיד בהצעה, ובהוספה לאתר משתמשים בו. התמונה לא משתנה.
  const titleEl = h("span", {}, title);
  const editBtn = h("button", { type: "button", class: "cw-btn cw-btn--secondary adm-acard__edit", "aria-label": `ערוך את שם המוצר: ${title}` }, "ערוך שם");
  editBtn.hidden = isViewer();
  const nameBox = h("p", { class: "adm-acard__title" }, titleEl, " ", editBtn);
  const farmTag = h("p", { class: "adm-acard__line" }, h("span", { class: "adm-tag adm-tag--warning" }, "בדוק שם משק"));
  const syncFarmTag = () => { farmTag.hidden = !eggMissingFarm(item.name); };
  syncFarmTag();
  editBtn.addEventListener("click", () => {
    const input = h("input", { type: "text", class: "adm-input adm-acard__name", value: item.name, maxlength: "100", "aria-label": "שם המוצר" });
    const save = h("button", { type: "button", class: "cw-btn cw-btn--primary" }, "שמור שם");
    const cancel = h("button", { type: "button", class: "cw-btn cw-btn--secondary" }, "ביטול");
    const close = () => {
      nameBox.replaceChildren(titleEl, " ", editBtn);
      editBtn.focus();
    };
    save.addEventListener("click", async () => {
      const next = input.value.replace(/\s+/g, " ").trim();
      if (next === item.name) return close();
      if (next.length < 2 || next.length > 100 || /[<>]/.test(next)) {
        msg.className = "adm-toadd__msg adm-error";
        msg.textContent = "השם צריך להיות 2 עד 100 תווים, בלי הסימנים < ו->.";
        input.focus();
        return;
      }
      save.disabled = cancel.disabled = input.disabled = true;
      try {
        await rpc("admin_suggestion_name", { p_id: item.id, p_name: next });
        item.name = next;
        title = titleOf();
        titleEl.textContent = title;
        syncFarmTag();
        catPicker.refreshSub();
        editBtn.setAttribute("aria-label", `ערוך את שם המוצר: ${title}`);
        promptBtn.setAttribute("aria-label", `העתק פרומפט: ${title}`);
        genImg.alt = `התמונה שנוצרה: ${title}`;
        msg.className = "adm-toadd__msg";
        msg.textContent = "";
        toast(`השם נשמר: ${title}`);
        close();
      } catch (e) {
        save.disabled = cancel.disabled = input.disabled = false;
        msg.className = "adm-toadd__msg adm-error";
        msg.textContent = `השם לא נשמר: ${errorText(e)}`;
      }
    });
    cancel.addEventListener("click", close);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") save.click();
      if (e.key === "Escape") close();
    });
    nameBox.replaceChildren(input, " ", save, " ", cancel);
    input.focus();
    input.select();
  });

  const card = h(
    "li",
    { class: `adm-acard adm-acard--toadd${needsReview(item) ? " adm-acard--review" : ""}` },
    imgBox,
    h(
      "div",
      { class: "adm-acard__body" },
      nameBox,
      farmTag,
      compare,
      reviewBox,
      holdBox,
      item.manufacturer ? h("p", { class: "adm-acard__line" }, item.manufacturer) : null,
      h("p", { class: "adm-acard__line" }, catPicker),
      h("p", { class: "adm-acard__line" }, "ברקוד ", h("bdi", { dir: "ltr" }, item.barcode), item.decided_at ? ` · אושר ${whenIL(item.decided_at)}` : ""),
      tagBox,
      scoreTag(item) ? h("p", { class: "adm-acard__line" }, scoreTag(item)) : null,
      diffs && needsReview(item) ? h("div", {}, h("p", { class: "adm-acard__line" }, "הבדלים שנמצאו מול תמונת הרשת:"), diffs) : null,
      refBox(item, title),
      msg,
    ),
    h("div", { class: "adm-acard__actions" }, h("div", { class: "adm-toadd__actions" }, uploadBtn, promptBtn, fileInput)),
  );
  if (item.has_image) lazy.observe(card);
  return card;
}

// הרשימה. כשמוצר אחד או יותר מחכה לתמונה: "העתק פרומפט אחד לכולם" ו"הורדת קובץ הפרומפטים" (מיילסטון 27)
export function buildToAdd(items) {
  if (!items.length) {
    return h("p", { class: "cw-notice" }, "אין מוצרים שמחכים להוספה. הצעה שתאשר בלשונית \"הצעות\" תופיע כאן.");
  }
  const allBtn = h("button", { type: "button", class: "cw-btn cw-btn--secondary" }, "העתק פרומפט אחד לכולם");
  const fileBtn = h("button", { type: "button", class: "cw-btn cw-btn--secondary" }, "הורדת קובץ הפרומפטים");
  const zipBtn = h("button", { type: "button", class: "cw-btn cw-btn--secondary" }, "הורדת תמונות הייחוס (ZIP)");
  const bar = h("div", { class: "adm-toadd__all" }, allBtn, fileBtn, zipBtn);
  const waiting = () => items.filter((i) => !i.has_image && i.img_status !== "regen");
  const refreshAll = () => {
    const n = waiting().length;
    bar.hidden = n < 1;
    allBtn.textContent = n === 1 ? "העתק את הפרומפט" : `העתק פרומפט אחד לכולם (${n})`;
    fileBtn.textContent = `הורדת קובץ הפרומפטים (${n})`;
    const refs = waiting().filter((i) => i.ref_image_url).length;
    zipBtn.hidden = refs < 1;
    zipBtn.textContent = `הורדת תמונות הייחוס (${refs}, ZIP)`;
  };
  allBtn.addEventListener("click", async () => {
    const list = waiting();
    const text = list.length === 1 ? imagePrompt(list[0]) : allImagesPrompt(list);
    toast((await copyText(text)) ? `הפרומפט ל-${list.length === 1 ? "מוצר אחד" : list.length + " מוצרים"} הועתק. הדבק אותו ב-ChatGPT.` : "לא הצלחתי להעתיק. נסה שוב.");
  });
  fileBtn.addEventListener("click", () => {
    const day = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jerusalem" });
    downloadBlob(new Blob([promptsMarkdown(waiting(), day)], { type: "text/markdown;charset=utf-8" }), `prompts-catalog-${day}.md`);
  });
  // תמונות הייחוס (מיילסטון 29): מורידים מהאתר המקורי ואורזים ב-ZIP בדפדפן. רק לפרומפט, לא לאתר.
  zipBtn.addEventListener("click", async () => {
    const list = waiting().filter((i) => i.ref_image_url);
    zipBtn.disabled = true;
    zipBtn.setAttribute("aria-busy", "true");
    const files = [];
    const failed = [];
    for (const item of list) {
      try {
        const res = await fetch(item.ref_image_url);
        if (!res.ok) throw new Error(String(res.status));
        files.push({ name: refFileName(item), data: new Uint8Array(await res.arrayBuffer()) });
      } catch {
        failed.push(item.name);
      }
    }
    zipBtn.disabled = false;
    zipBtn.removeAttribute("aria-busy");
    if (!files.length) {
      toast("לא הצלחתי להוריד את תמונות הייחוס. נסה שוב מאוחר יותר.", { error: true });
      return;
    }
    const day = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jerusalem" });
    downloadBlob(new Blob([makeZip(files)], { type: "application/zip" }), `refs-catalog-${day}.zip`);
    toast(failed.length ? `ירדו ${files.length} תמונות. לא ירדו: ${failed.join(", ")}.` : `ירדו ${files.length} תמונות ייחוס. העלה את ה-ZIP ל-ChatGPT יחד עם הפרומפט.`, { error: false });
  });
  // התמונות שמחכות לאישור קודם, מהציון הנמוך לגבוה: החשודות בראש
  const rank = (i) => (needsReview(i) ? Number(i.img_score ?? 0) : i.img_status === "hold" ? 2000 : 1000);
  items.sort((a, b) => rank(a) - rank(b));
  const good = items.filter((i) => needsReview(i) && Number(i.img_score) >= GOOD_SCORE);
  const goodBtn = good.length && !isViewer() ? h("button", { type: "button", class: "cw-btn cw-btn--confirm" }, `אשר את כל התמונות עם ציון ${GOOD_SCORE} ומעלה (${good.length})`) : null;
  goodBtn?.addEventListener("click", async () => {
    if (!window.confirm(`לאשר ${good.length} תמונות בלי לעבור עליהן אחת אחת?`)) return;
    goodBtn.disabled = true;
    let failed = 0;
    for (const [n, item] of good.entries()) {
      goodBtn.textContent = `מאשר… ${n + 1} מתוך ${good.length}`;
      try {
        await rpc("admin_image_decide", { p_id: item.id, p_decision: "approve" });
      } catch {
        failed++;
      }
    }
    toast(failed ? `אושרו ${good.length - failed}, נכשלו ${failed}.` : `אושרו ${good.length} תמונות.`, { error: failed > 0 });
    reloadScreen();
  });
  const ul = h("ul", { class: "adm-acards adm-acards--grid" }, items.map((i) => toAddCard(i, refreshAll)));
  refreshAll();
  return h(
    "div",
    {},
    isViewer() ? null : h("p", { class: "adm-muted adm-section__sub" }, "התמונות נוצרות אוטומטית. מאשרים כל תמונה אחרי שמשווים אותה לתמונת הרשת, או מבקשים \"צור מחדש\", או מעלים תמונה משלך. כשהכול \"מוכן\", כותבים ל-Claude: \"תוסיף את המוצרים המאושרים\"."),
    goodBtn,
    bar,
    ul,
  );
}
