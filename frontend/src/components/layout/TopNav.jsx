import { useState } from "react";
import { Search, ShoppingCart, UserRound } from "lucide-react";
import { NavLink, useNavigate } from "react-router-dom";
import CartCountBadge from "./CartCountBadge";
import { useCartTicketCount } from "../../utils/useCartTicketCount";
import "./TopNav.css";

export const RIO_LOGO_URL = "https://a3s.fi/swift/v1/rio_media/rio-logo.png";

export default function TopNav({ user, nickname, authState, isLoggedIn, isAdmin }) {
    const [searchTerm, setSearchTerm] = useState("");
    const [failedAvatarUrl, setFailedAvatarUrl] = useState(null);
    const navigate = useNavigate();
    const cartTicketCount = useCartTicketCount();
    const avatarUrl = user?.avatarUrl ?? user?.avatar_url ?? null;
    const showAvatarImage = Boolean(avatarUrl) && failedAvatarUrl !== avatarUrl;

    const handleSearch = (event) => {
        if (event.key === "Enter" || event.type === "click") {
            const cleanedSearch = searchTerm.trim().toLowerCase();

            if (cleanedSearch) {
                navigate(`/explore?search=${encodeURIComponent(cleanedSearch)}`);
            }
        }
    };

    return (
        <header className="top-nav">
            <div className="top-nav-left">
                <div className="top-nav-logo">
                    <img src={RIO_LOGO_URL} alt="Rio Cinema Logo" />
                </div>
                <nav className="top-nav-links" aria-label="Primary navigation">
                    <NavLink
                        to="/"
                        className={({ isActive }) => (isActive ? "top-link active" : "top-link")}
                    >
                        Home
                    </NavLink>
                    <NavLink
                        to="/explore"
                        className={({ isActive }) => (isActive ? "top-link active" : "top-link")}
                    >
                        Explore
                    </NavLink>
                    {isAdmin && (
                        <NavLink
                            to="/admin"
                            className={({ isActive }) =>
                                isActive ? "top-link active" : "top-link"
                            }
                        >
                            Admin
                        </NavLink>
                    )}
                </nav>
            </div>

            <div className="top-nav-search">
                <Search
                    size={16}
                    className="search-icon"
                    onClick={handleSearch}
                    style={{ cursor: "pointer" }}
                />
                <input
                    type="text"
                    placeholder="Search your favourite movie"
                    value={searchTerm}
                    onChange={(event) => setSearchTerm(event.target.value)}
                    onKeyDown={handleSearch}
                />
            </div>

            <div className="top-nav-right">
                <NavLink
                    to="/cart"
                    className="top-cart-link"
                    aria-label={cartTicketCount > 0 ? `Cart, ${cartTicketCount} tickets` : "Cart"}
                >
                    <span className="cart-nav-icon">
                        <ShoppingCart size={18} />
                        <CartCountBadge count={cartTicketCount} />
                    </span>
                    <span>Cart</span>
                </NavLink>
                {authState === "checking" ? (
                    <span className="top-auth-status" role="status">
                        Checking profile…
                    </span>
                ) : isLoggedIn ? (
                    <div className="top-authenticated-profile">
                        <NavLink
                            to="/profile"
                            className="top-user-profile"
                            aria-label={`Profile for ${user.email}`}
                        >
                            <span className="top-avatar-placeholder" aria-hidden="true">
                                {showAvatarImage ? (
                                    <img
                                        src={avatarUrl}
                                        alt=""
                                        className="top-avatar-image"
                                        referrerPolicy="no-referrer"
                                        onError={() => setFailedAvatarUrl(avatarUrl)}
                                    />
                                ) : (
                                    nickname?.[0]?.toUpperCase() || <UserRound size={18} />
                                )}
                            </span>
                            <span className="top-user-info">
                                <span className="top-username">{nickname}</span>
                                <span className="top-user-role">Profile</span>
                            </span>
                        </NavLink>
                    </div>
                ) : (
                    <NavLink
                        className="top-auth-button"
                        to="/login"
                        title={
                            authState === "unavailable"
                                ? "Login service may be unavailable"
                                : undefined
                        }
                    >
                        <UserRound size={17} />
                        <span>Sign in</span>
                    </NavLink>
                )}
            </div>
        </header>
    );
}
