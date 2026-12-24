/** Where each size of the site's icon is: the super admin's own, or the one the app comes with. */
const BUILT_IN = { 96: "/icons/favicon-96x96.png", 180: "/icons/apple-touch-icon.png", 192: "/icons/192.png", 512: "/icons/512.png", maskable: "/icons/maskable-512.png" } as const;
export const iconAt = (own: string | null, size: keyof typeof BUILT_IN | `${keyof typeof BUILT_IN}`) => (own ? `/site-icon/${own}-${size}.png` : BUILT_IN[size as keyof typeof BUILT_IN]);
