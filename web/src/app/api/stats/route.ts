import { json, route } from "@/server/http";
import { getStore } from "@/server/store";

export const runtime = "nodejs";

export const GET = route(async () => json(await getStore().stats()));
