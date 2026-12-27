/**
 * Runs while the browser reads the page's HTML, before anything is painted: for what only this computer
 * knows. In the browser React must not run it again, so there it is plain text
 * (node_modules/next/dist/docs/01-app/02-guides/preventing-flash-before-hydration.md).
 */
export function InlineScript({ html }: { html: string }) {
  return <script type={typeof window === "undefined" ? "text/javascript" : "text/plain"} suppressHydrationWarning
    dangerouslySetInnerHTML={{ __html: html }} />;
}
