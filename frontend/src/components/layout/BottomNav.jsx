import { Home, Compass, ShoppingCart, ShieldCheck, User } from "lucide-react";
import { NavLink } from "react-router-dom";
import CartCountBadge from "./CartCountBadge";
import { useCartTicketCount } from "../../utils/useCartTicketCount";
import "./BottomNav.css";

export default function BottomNav({ isAdmin, isLoggedIn }) {
  const cartTicketCount = useCartTicketCount();

  return (
    <nav className="bottom-nav" aria-label="Mobile navigation">
      <NavLink to="/" className="nav-link-wrapper">
        {({ isActive }) => (
          <div className={`nav-item ${isActive ? "active" : ""}`}>
            <Home size={20} fill={isActive ? "currentColor" : "none"} />
            <span>Home</span>
          </div>
        )}
      </NavLink>

      <NavLink to="/explore" className="nav-link-wrapper">
        {({ isActive }) => (
          <div className={`nav-item ${isActive ? "active" : ""}`}>
            <Compass size={20} fill={isActive ? "currentColor" : "none"} />
            <span>Explore</span>
          </div>
        )}
      </NavLink>

      <NavLink
        to="/cart"
        className="nav-link-wrapper"
        aria-label={
          cartTicketCount > 0 ? `Cart, ${cartTicketCount} tickets` : "Cart"
        }
      >
        {({ isActive }) => (
          <div className={`nav-item ${isActive ? "active" : ""}`}>
            <span className="cart-nav-icon">
              <ShoppingCart
                size={20}
                fill={isActive ? "currentColor" : "none"}
              />
              <CartCountBadge count={cartTicketCount} />
            </span>
            <span>Cart</span>
          </div>
        )}
      </NavLink>

      {isAdmin && (
        <NavLink to="/admin" className="nav-link-wrapper">
          {({ isActive }) => (
            <div className={`nav-item ${isActive ? "active" : ""}`}>
              <ShieldCheck
                size={20}
                fill={isActive ? "currentColor" : "none"}
              />
              <span>Admin</span>
            </div>
          )}
        </NavLink>
      )}

      <NavLink
        to={isLoggedIn ? "/profile" : "/login"}
        className="nav-link-wrapper"
      >
        {({ isActive }) => (
          <div className={`nav-item ${isActive ? "active" : ""}`}>
            <User size={20} fill={isActive ? "currentColor" : "none"} />
            <span>Profile</span>
          </div>
        )}
      </NavLink>
    </nav>
  );
}
