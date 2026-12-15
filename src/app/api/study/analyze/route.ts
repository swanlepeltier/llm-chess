import { guardRequest } from "@/lib/server/guard";
import { analyzeStudy, parseStudyPosition, readStudyBody, studyErrorResponse } from "@/lib/study-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 15;

export async function POST(request: Request): Promise<Response> {
  const denied = guardRequest(request);
  if (denied) return denied;
  try {
    const position = parseStudyPosition(await readStudyBody(request));
    return Response.json({ lines: await analyzeStudy(position, request.signal) });
  } catch (error) {
    return studyErrorResponse(error);
  }
}
