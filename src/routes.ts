/**
 * Route paths shared by the host's web server and the browser bundle.
 *
 * This module must stay dependency-free: the client bundle imports it, so no
 * `node:` builtins and no server-only imports may reach it.
 *
 * @module dsh-honey-guard/routes
 */

/** Where the settings card fetches the substitution log. */
export const HONEY_LOG_ROUTE = '/api/honey-guard/log'
/** Where the session panel polls the guard's per-session counters. */
export const HONEY_SESSION_ROUTE = '/api/honey-guard/session'
/** Where the selection action marks values sensitive. */
export const HONEY_MARK_ROUTE = '/api/honey-guard/mark'
