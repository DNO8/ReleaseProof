import { gsap } from "gsap";
import { SplitText } from "gsap/SplitText";

gsap.registerPlugin(SplitText);

export function animateHero() {
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  if (motion.matches) return;

  const title = document.querySelector(".hero h1");
  const lead = document.querySelector(".hero .lead");
  const tag = document.querySelector(".hero-tag");
  const terminal = document.querySelector("#release-workspace:not([hidden])");
  const language = document.getElementById("language");
  const splits = [];
  let timeline;

  const finish = () => {
    timeline?.revert();
    for (const split of splits) split.revert();
    // Restore the original text before i18n edits it or when motion is disabled.
    language.removeEventListener("change", finish, true);
    motion.removeEventListener("change", finish);
  };

  try {
    splits.push(SplitText.create(title, { type: "words", aria: "auto" }));
    splits.push(SplitText.create(lead, { type: "words", aria: "auto" }));
    timeline = gsap.timeline({ defaults: { ease: "power2.out" }, onComplete: finish });
    timeline.from(tag, { opacity: 0.55, duration: 0.32 }, 0);
    timeline.from(splits[0].words, { opacity: 0.25, y: 14, duration: 0.48, stagger: { amount: 0.24 } }, 0.03);
    timeline.from(splits[1].words, { opacity: 0.4, y: 5, duration: 0.35, stagger: { amount: 0.22 } }, 0.26);
    if (terminal) timeline.from(terminal, { opacity: 0, duration: 0.68 }, 0.12);
    language.addEventListener("change", finish, true);
    motion.addEventListener("change", finish);
  } catch {
    // The animation is optional; never hide the demo if enhancement fails.
    finish();
  }
}
