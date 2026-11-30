import { ensureSchema, currentUser, isAdmin } from "./bets.js";

export async function adminUser(request, env) {
  await ensureSchema(env);
  const user = await currentUser(request, env);
  return user && isAdmin(env, user.id) ? user : null;
}
