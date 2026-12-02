import { stringify } from "yaml";

export const goodPost = {
  title: "A practical guide to caring for aircraft",
  description: "Learn how to care for your aircraft with practical cleaning steps, a simple maintenance schedule, and advice for protecting its finish.",
  date: "2026-12-02",
  author: "Eric Grill",
  tags: ["aircraft"],
  image: "/images/aircraft.webp",
  imageAlt: "A clean aircraft parked outside its hangar",
};

export function markdown(data: unknown = goodPost): string {
  return `---\n${stringify(data)}---\n\n# Body\n`;
}
