/**
 * Cache policy for authenticated card images (original + thumbnail).
 *
 * - `private`: authenticated PII must never be stored by a CDN / shared cache.
 * - Short max-age: access is re-checked (ownership / share scope) at most this long after a
 *   card is unshared or deleted, instead of a viewer's browser keeping the image for a year.
 * - No `immutable`: it tells browsers not to revalidate even on reload, which is wrong for
 *   a resource whose access can be revoked.
 */
export const CARD_IMAGE_CACHE_SECONDS = 3600;
export const CARD_IMAGE_CACHE_CONTROL = `private, max-age=${CARD_IMAGE_CACHE_SECONDS}`;
