// "ממתינים להוספה" (אישורים ← קטלוג ← להוספה): הצעות קטלוג שאושרו ועוד לא נוספו לאתר.
// לכל מוצר: מצב ("מחכה לתמונה" או "מוכן"), הפרומפט ל-ChatGPT, "העתק", והעלאת תמונה לדלי הפרטי.
// הנתונים מ-admin_to_add(). את ההוספה לאתר עושים בשיחה עם Claude ("תוסיף את המוצרים המאושרים").
import { uploadImage, signedImageUrl } from "./api.js?v=2";
import { toast, errorText } from "./actions.js?v=3";
import { h, icon, whenIL } from "./ui.js?v=1";

const MAX_BYTES = 2 * 1024 * 1024;
const MIN_SIDE = 1024;

// התבנית מנספח מסמך 10 ההיבטים (spec/dashboard/product-10-definitions.md), מילה במילה.
// רק שתי השורות הראשונות מתמלאות: שם וגודל, וברקוד.
export function imagePrompt({ name, size, barcode }) {
  return [
    `Product: ${name}${size ? `, ${size}` : ""}`,
    `File name: ${barcode}.jpg`,
    "",
    "Create a clean e-commerce product photo of this Israeli supermarket product, exactly as it looks on the shelf in Israel (original packaging, Hebrew label, brand colors).",
    "",
    "Requirements:",
    "- Square image, 1:1, at least 1024x1024 pixels.",
    "- Pure white background (#FFFFFF), no gradient, no texture, no floor line.",
    "- The product alone, front view, centered, filling about 80% of the frame.",
    "- Soft, even studio lighting. A very light shadow under the product is OK.",
    "- No hands, no props, no extra products, no text or logos added outside the packaging, no watermark.",
    "- Sharp and realistic, like a photo on a supermarket website.",
    "",
    "Save the image as a JPG file with exactly the file name given above, and give me a download link to that file.",
  ].join("\n");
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

function stateTag(ready) {
  return ready
    ? h("span", { class: "adm-tag adm-tag--ok" }, "✓ מוכן. בקש מ-Claude להוסיף")
    : h("span", { class: "adm-tag adm-tag--warning" }, "מחכה לתמונה");
}

function toAddCard(item, onChange) {
  const title = `${item.name}${item.size ? ` ${item.size}` : ""}`;
  const prompt = imagePrompt(item);
  const imgBox = h("div", { class: "adm-acard__img" }, icon("basket", "adm-icon"));
  const tagBox = h("p", { class: "adm-acard__line" }, stateTag(item.has_image));
  const fileInput = h("input", { type: "file", accept: "image/jpeg,.jpg,.jpeg", class: "adm-sr", tabindex: "-1", "aria-hidden": "true" });
  const uploadBtn = h("button", { type: "button", class: "cw-btn cw-btn--primary" }, item.has_image ? "החלף תמונה" : "העלה תמונה");
  const copyBtn = h("button", { type: "button", class: "cw-btn cw-btn--secondary" }, "העתק פרומפט");
  const msg = h("p", { class: "adm-toadd__msg", role: "status", "aria-live": "polite" });

  const showImage = async () => {
    try {
      const url = await signedImageUrl(item.barcode);
      if (url) imgBox.replaceChildren(h("img", { src: url, alt: `התמונה שהועלתה: ${title}`, width: 64, height: 64 }));
    } catch {
      // בלי תמונה: נשאר האייקון
    }
  };
  if (item.has_image) showImage();

  copyBtn.addEventListener("click", async () => {
    toast((await copyText(prompt)) ? `הפרומפט של ${title} הועתק. הדבק אותו ב-ChatGPT.` : "לא הצלחתי להעתיק. סמן את הטקסט והעתק ידנית.", { error: false });
  });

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
    try {
      await uploadImage(item.barcode, file);
      item.has_image = true;
      tagBox.replaceChildren(stateTag(true));
      uploadBtn.textContent = "החלף תמונה";
      msg.textContent = "";
      toast(`התמונה של ${title} הועלתה. המוצר מוכן להוספה.`);
      showImage();
      onChange();
    } catch (e) {
      msg.className = "adm-toadd__msg adm-error";
      msg.textContent = `ההעלאה נכשלה: ${errorText(e)}`;
    } finally {
      uploadBtn.disabled = false;
      uploadBtn.removeAttribute("aria-busy");
    }
  });

  return h(
    "li",
    { class: "adm-acard adm-acard--toadd" },
    imgBox,
    h(
      "div",
      { class: "adm-acard__body" },
      h("p", { class: "adm-acard__title" }, title),
      h("p", { class: "adm-acard__line" }, [item.manufacturer, item.category].filter(Boolean).join(" · ") || null),
      h("p", { class: "adm-acard__line" }, "ברקוד ", h("bdi", { dir: "ltr" }, item.barcode), item.decided_at ? ` · אושר ${whenIL(item.decided_at)}` : ""),
      tagBox,
      h("pre", { class: "adm-prompt", dir: "ltr", lang: "en", tabindex: "0", "aria-label": `הפרומפט ל-ChatGPT: ${title}` }, prompt),
      msg,
    ),
    h("div", { class: "adm-acard__actions adm-toadd__actions" }, copyBtn, uploadBtn, fileInput),
  );
}

// הרשימה, ו"העתק את כל הפרומפטים" כשיותר ממוצר אחד מחכה לתמונה
export function buildToAdd(items) {
  if (!items.length) {
    return h("p", { class: "cw-notice" }, "אין מוצרים שמחכים להוספה. הצעה שתאשר בלשונית \"הצעות\" תופיע כאן.");
  }
  const allBtn = h("button", { type: "button", class: "cw-btn cw-btn--secondary adm-toadd__all" }, "העתק את כל הפרומפטים");
  const waiting = () => items.filter((i) => !i.has_image);
  const refreshAll = () => {
    const n = waiting().length;
    allBtn.hidden = n < 2;
    allBtn.textContent = `העתק את כל הפרומפטים (${n})`;
  };
  allBtn.addEventListener("click", async () => {
    const list = waiting();
    const text = list.map(imagePrompt).join("\n\n-----\n\n");
    toast((await copyText(text)) ? `${list.length} פרומפטים הועתקו.` : "לא הצלחתי להעתיק. נסה שוב.");
  });
  const ul = h("ul", { class: "adm-acards" }, items.map((i) => toAddCard(i, refreshAll)));
  refreshAll();
  return h(
    "div",
    {},
    h("p", { class: "adm-muted adm-section__sub" }, "מעתיקים את הפרומפט ל-ChatGPT, מורידים את התמונה ומעלים אותה כאן. כשהכול \"מוכן\", כותבים ל-Claude: \"תוסיף את המוצרים המאושרים\"."),
    ul,
    allBtn,
  );
}
