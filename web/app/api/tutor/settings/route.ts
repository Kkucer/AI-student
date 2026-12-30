import { deleteTutorSettings, getTutorSettings, saveTutorSettings, switchTutorSource, tutorSettingsFailure } from "@/lib/tutor-credential-server";

export const runtime = "nodejs";

export async function POST(request:Request) {
  try { return await switchTutorSource(request); }
  catch (error) { return tutorSettingsFailure(error); }
}

export async function GET(request: Request) {
  try { return await getTutorSettings(request); }
  catch (error) { return tutorSettingsFailure(error); }
}

export async function PUT(request: Request) {
  try { return await saveTutorSettings(request); }
  catch (error) { return tutorSettingsFailure(error); }
}

export async function DELETE(request: Request) {
  try { return await deleteTutorSettings(request); }
  catch (error) { return tutorSettingsFailure(error); }
}

