import type { AnchorHTMLAttributes, MouseEvent } from "react";
import { Link, useInRouterContext } from "react-router-dom";

export interface StorefrontLinkProps
  extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> {
  to: string;
  onPlainClick?: () => void;
}

export function StorefrontLink({ to, onPlainClick, onClick, ...rest }: StorefrontLinkProps) {
  const inRouter = useInRouterContext();
  const handleClick = (e: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e);
    if (!e.defaultPrevented && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
      if (onPlainClick) e.preventDefault();
      onPlainClick?.();
    }
  };
  if (inRouter) {
    return <Link to={to} onClick={handleClick} {...rest} />;
  }
  return <a href={`#${to.replace(/^\/+/, "")}`} onClick={handleClick} {...rest} />;
}
