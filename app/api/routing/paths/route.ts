import { handleRoutePaths } from "@/lib/routing/paths-handler";

export function POST(request: Request) {
  return handleRoutePaths(request);
}
