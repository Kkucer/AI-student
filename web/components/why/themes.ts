// Keep the original stored names so existing installations retain their colours.
export const themes = [
  { id: "dark", name: "青墨", tone: "dark" },
  { id: "light", name: "暖纸", tone: "light" },
  { id: "pine", name: "松林", tone: "dark" },
  { id: "sky", name: "晴空", tone: "light" },
  { id: "ember", name: "暮霞", tone: "dark" },
  { id: "mint", name: "薄荷", tone: "light" },
  { id: "newyear", name: "新年", tone: "light" },
] as const;
export type Palette = typeof themes[number]["id"];
export const themeKey = "whyboard:theme";
export const motionKey = "whyboard:pause-motion";

// Apply these before first paint, including on full reloads in the desktop WebView.
export const appearanceScript = `try {
  const root=document.documentElement, list=${JSON.stringify(themes)};
  const saved=localStorage.getItem('${themeKey}');
  const theme=list.find(t=>t.id===saved)||list[0];
  root.dataset.palette=theme.id;root.dataset.theme=theme.tone;
  if(localStorage.getItem('${motionKey}')==='1')root.dataset.motion='paused';
} catch {}`;
