import { useCallback, useEffect, useState } from "react";
import { BrowserRouter as Router, Routes, Route, Navigate } from "react-router-dom";
import HomePage from "./pages/HomePage";
import ExplorePage from "./pages/ExplorePage";
import DetailsPage from "./pages/DetailsPage";
import AdminPage from "./pages/AdminPage";
import CartPage from "./pages/CartPage";
import LoginPage from "./pages/LoginPage";
import RegisterPage from "./pages/RegisterPage";
import VerifyEmailPage from "./pages/VerifyEmailPage";
import SelectSeatsPage from "./pages/SelectSeatsPage";
import CheckoutPage from "./pages/CheckoutPage";
import PaymentResultPage from "./pages/PaymentResultPage";
import ProfilePage from "./pages/ProfilePage";
import PrivacyPolicyPage from "./pages/PrivacyPolicyPage";

import TopNav from "./components/layout/TopNav";
import BottomNav from "./components/layout/BottomNav";
import Footer from "./components/layout/Footer";

export default function App() {
    const [user, setUser] = useState(null);
    const [authState, setAuthState] = useState("checking");
    const [logoutPending, setLogoutPending] = useState(false);
    const isLoggedIn = Boolean(user);
    const isAdmin = Boolean(user?.isAdmin ?? user?.is_admin);
    const googleFallback = user?.email?.split("@")[0];
    const nickname =
        user?.displayName ||
        (user?.username && !user.username.startsWith("google_") ? user.username : googleFallback) ||
        null;

    useEffect(() => {
        let active = true;

        fetch("/api/auth/me", {
            credentials: "same-origin",
            headers: { Accept: "application/json" },
        })
            .then(async (response) => {
                if (response.status === 401) return null;
                if (!response.ok) throw new Error("Could not check sign-in status.");
                return response.json();
            })
            .then((result) => {
                if (!active) return;
                setUser(result?.user ?? null);
                setAuthState(result?.user ? "signed-in" : "signed-out");
            })
            .catch(() => {
                if (active) setAuthState("unavailable");
            });

        return () => {
            active = false;
        };
    }, []);

    const handleLogout = async () => {
        setLogoutPending(true);
        try {
            const response = await fetch("/api/auth/logout", {
                method: "POST",
                credentials: "same-origin",
                headers: { Accept: "application/json" },
            });
            if (!response.ok) throw new Error("Could not sign out.");
            setUser(null);
            setAuthState("signed-out");
            return true;
        } catch {
            return false;
        } finally {
            setLogoutPending(false);
        }
    };

    const handleAuthenticated = useCallback((authenticatedUser) => {
        setUser(authenticatedUser);
        setAuthState("signed-in");
    }, []);

    return (
        <Router>
            <TopNav
                user={user}
                nickname={nickname}
                authState={authState}
                isLoggedIn={isLoggedIn}
                isAdmin={isAdmin}
            />
            <main>
                <Routes>
                    <Route
                        path="/"
                        element={<HomePage isLoggedIn={isLoggedIn} nickname={nickname} />}
                    />
                    <Route path="/explore" element={<ExplorePage />} />
                    <Route path="/details/:id" element={<DetailsPage />} />
                    <Route path="/privacy-policy" element={<PrivacyPolicyPage />} />
                    <Route
                        path="/admin"
                        element={
                            authState === "checking" ? (
                                <div style={{ padding: 20, textAlign: "center" }} role="status">
                                    Checking permissions...
                                </div>
                            ) : !isLoggedIn ? (
                                <Navigate to="/login" replace />
                            ) : !isAdmin ? (
                                <div style={{ padding: 20, textAlign: "center" }} role="alert">
                                    Access denied. Administrator privileges are required.
                                </div>
                            ) : (
                                <AdminPage />
                            )
                        }
                    />
                    <Route
                        path="/login"
                        element={<LoginPage onAuthenticated={handleAuthenticated} />}
                    />
                    <Route
                        path="/register"
                        element={<RegisterPage onAuthenticated={handleAuthenticated} />}
                    />
                    <Route
                        path="/verify-email"
                        element={<VerifyEmailPage onUserUpdated={handleAuthenticated} />}
                    />
                    <Route path="/seats/:id" element={<SelectSeatsPage />} />
                    <Route path="/cart" element={<CartPage />} />
                    <Route
                        path="/checkout"
                        element={<CheckoutPage user={user} authState={authState} />}
                    />
                    <Route path="/checkout/success" element={<PaymentResultPage key="success" />} />
                    <Route
                        path="/checkout/cancel"
                        element={<PaymentResultPage key="cancel" cancelled />}
                    />
                    <Route
                        path="/profile"
                        element={
                            authState === "checking" ? (
                                <div style={{ padding: 20, textAlign: "center" }} role="status">
                                    Checking profile…
                                </div>
                            ) : authState === "signed-out" ? (
                                <Navigate to="/login" replace />
                            ) : authState === "unavailable" ? (
                                <div style={{ padding: 20, textAlign: "center" }} role="alert">
                                    Profile is unavailable because sign-in status could not be
                                    checked. Please try again.
                                </div>
                            ) : (
                                <ProfilePage
                                    user={user}
                                    onUserUpdated={handleAuthenticated}
                                    onLogout={handleLogout}
                                    logoutPending={logoutPending}
                                />
                            )
                        }
                    />
                </Routes>
            </main>
            <Footer />
            <BottomNav isAdmin={isAdmin} isLoggedIn={isLoggedIn} />
        </Router>
    );
}
