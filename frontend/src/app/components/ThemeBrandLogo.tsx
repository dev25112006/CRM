export function ThemeBrandLogo({ className, alt }: { className: string; alt: string }) {
  return (
    <>
      <img className={`${className} theme-brand-logo-light`} src="/brand-workspace.png" alt={alt} />
      <img className={`${className} theme-brand-logo-dark`} src="/brand-signin.png" alt="" aria-hidden="true" />
    </>
  );
}
