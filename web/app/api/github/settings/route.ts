import { configureGitHub, deleteGitHubSettings, getGitHubSettings, githubFailure } from "@/lib/github-settings-server";

export async function GET(request: Request) {
  try { return await getGitHubSettings(request); }
  catch (error) { return githubFailure(error); }
}

export async function POST(request: Request) {
  try { return await configureGitHub(request, true); }
  catch (error) { return githubFailure(error); }
}

export async function PUT(request: Request) {
  try { return await configureGitHub(request, false); }
  catch (error) { return githubFailure(error); }
}

export async function DELETE(request: Request) {
  try { return await deleteGitHubSettings(request); }
  catch (error) { return githubFailure(error); }
}
