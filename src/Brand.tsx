/* Identidade Meryw (rebranding de 2026-12-21, antes Painel
   Financeiro): logo oficial em /logo-meryw.png (M em picos âmbar
   sobre marinho), usada no cabeçalho, na tela de entrada, no
   admin, nas páginas legais e no rodapé. Favicon/PWA/Android usam
   os mesmos arquivos gerados a partir dela em public/ e
   android-app/. */
export function BrandLogo({ size = 40, className = "" }: {
  size?: number; className?: string;
}) {
  return (
    <img src="/logo-meryw.png" alt="" aria-hidden width={size} height={size}
      decoding="async" draggable={false}
      className={`aspect-square max-w-full shrink-0 select-none rounded-[24%] object-cover shadow-[0_8px_20px_-8px_rgb(11_31_58/0.7)] ${className}`}
      style={{ width: size }} />
  );
}

export function BrandName({ size = 40, name = "Meryw", className = "" }: {
  size?: number; name?: string; className?: string;
}) {
  return (
    <span className={`inline-flex max-w-full min-w-0 items-center gap-2.5 ${className}`}>
      <BrandLogo size={size} />
      {/* Nome proporcional à logo: 40px -> 18px (cabeçalho),
          52px -> ~23px (entrada/manutenção), sem ficar miúdo. */}
      <span className="min-w-0 truncate font-black leading-tight tracking-tight"
        style={{ fontSize: Math.round(size * 0.45) }}>{name}</span>
    </span>
  );
}
