// Only the standalone desktop build offers the official connection by default.
// Provider secrets belong exclusively in the Worker.
export const publicStudySite = "https://whyboard-api.3946156470.workers.dev";
export const cloudStudy = { enabled: process.env.NEXT_PUBLIC_WHYBOARD_DESKTOP === "1" };
