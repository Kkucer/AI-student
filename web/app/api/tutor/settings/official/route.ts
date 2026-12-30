import { privateResponse } from "@/lib/account-server";
import { getOfficialCatalog, tutorSettingsFailure } from "@/lib/tutor-credential-server";

export const runtime="nodejs";

export async function GET(request:Request){
  try {return privateResponse(await getOfficialCatalog(request));}
  catch(error){return tutorSettingsFailure(error);}
}
