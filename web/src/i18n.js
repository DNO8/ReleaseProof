import en from "./strings.en.json";

const $ = id => document.getElementById(id);
const original = new Map([...document.querySelectorAll("[data-es]")].map(el=>[el,el.textContent]));
const labels = new Map([...document.querySelectorAll("[data-aria-es]")].map(el=>[el,el.getAttribute("aria-label")]));
const updates = new Map();
let language = "en";

export function translate(message, params = {}, locale = language) {
  const parts = ["La transacción anterior sigue pendiente. Revisa su hash: ", "La transacción anterior ya tiene resultado. Revisa primero: "];
  const prefix = parts.find(p=>message.startsWith(p));
  const pattern = locale === "es" ? message : (en[message] ?? (prefix ? en[prefix] + message.slice(prefix.length) : message));
  return pattern.replace(/\{(\w+)\}/g, (all, name)=>Object.hasOwn(params,name) ? translate(String(params[name]),{},locale) : all);
}
export function setCopy(el, message, params) {
  updates.set(el,[message,params]);
  el.textContent = translate(message,params);
}
function setLanguage(locale) {
  language = locale === "es" ? "es" : "en";
  document.documentElement.lang = language;
  $("language").value = language;
  for (const [el,english] of original) if (!updates.has(el)) el.textContent = language === "es" ? el.dataset.es : english;
  for (const [el,english] of labels) el.setAttribute("aria-label", language === "es" ? el.dataset.ariaEs : english);
  for (const [el,[message,params]] of updates) el.textContent = translate(message,params);
}
setLanguage(new URL(location.href).searchParams.get("lang"));
$("language").addEventListener("change", (event) => {
  setLanguage(event.target.value);
  const url = new URL(location.href);
  if (language === "es") url.searchParams.set("lang","es");
  else url.searchParams.delete("lang");
  history.replaceState(history.state,"",url);
});
