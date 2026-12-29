// Leave the lesson/atlas open while the settings tab changes the shared local preference.
export async function chooseTheme(page,name) {
  const settings=await page.context().newPage();
  try {
    await settings.goto("/settings");
    await settings.locator(".wb-settings-form").waitFor();
    const radio=settings.getByRole("radio",{name,exact:true});
    await radio.check();
    await page.waitForFunction(id=>document.documentElement.dataset.palette===id,await radio.inputValue());
  } finally { await settings.close(); }
}
