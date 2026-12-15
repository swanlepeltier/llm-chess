import { guardRequest } from "@/lib/server/guard";
import { coachStudy, readStudyBody, studyErrorResponse } from "@/lib/study-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 45;

export async function POST(request: Request): Promise<Response> {
  const denied = guardRequest(request);
  if (denied) return denied;
  try {
    return Response.json(await coachStudy(await readStudyBody(request), request.signal));
  } catch (error) {
    return studyErrorResponse(error);
  }
}
