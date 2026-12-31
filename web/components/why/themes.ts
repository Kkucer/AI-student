// Keep the original stored names so existing installations retain their colours.
export const themes = [
  { id: "dark", name: "青墨", tone: "dark" },
  { id: "light", name: "暖纸", tone: "light" },
  { id: "pine", name: "松林", tone: "dark" },
  { id: "sky", name: "晴空", tone: "light" },
  { id: "ember", name: "暮霞", tone: "dark" },
  { id: "mint", name: "薄荷", tone: "light" },
  { id: "newyear", name: "新年", tone: "light" },
  { id: "rain", name: "夜雨", tone: "dark" },
] as const;
export type Palette = typeof themes[number]["id"];
export const defaultTheme = themes.find(t=>t.id==="newyear")!;
export const themeKey = "whyboard:theme";
export const motionKey = "whyboard:pause-motion";

// Apply these before first paint, including on full reloads in the desktop WebView.
export const appearanceScript = `{
  const root=document.documentElement, list=${JSON.stringify(themes)};
  let saved;
  try {
    saved=localStorage.getItem('${themeKey}');
    if(localStorage.getItem('${motionKey}')==='1')root.dataset.motion='paused';
  } catch {}
  const theme=list.find(t=>t.id===saved)||${JSON.stringify(defaultTheme)};
  root.dataset.palette=theme.id;root.dataset.theme=theme.tone;
}`;
