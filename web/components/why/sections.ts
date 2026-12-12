export const sections = [
  { href: "/", label: "首页" },
  { href: "/learn", label: "学习" },
  { href: "/review", label: "复习" },
  { href: "/exam", label: "考试" },
  { href: "/map", label: "知识图谱" },
  { href: "/settings", label: "设置" },
] as const;

export function sectionTravel(from: number, to: number) {
  return to > from ? "wb-forward" : "wb-back";
}

export function sectionIndex(path: string) {
  return sections.findIndex(({ href }) => path === href || (href !== "/" && path.startsWith(`${href}/`)));
}
