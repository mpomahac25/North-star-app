import "./CartCountBadge.css";

export default function CartCountBadge({ count }) {
  if (count < 1) return null;

  return (
    <span className="cart-count-badge" aria-hidden="true">
      {count > 99 ? "99+" : count}
    </span>
  );
}
