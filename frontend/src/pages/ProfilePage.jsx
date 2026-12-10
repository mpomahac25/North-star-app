import { useEffect, useState } from "react";
import { LogOut, MailCheck, Ticket, UserRound } from "lucide-react";
import { requestCurrentUserEmailChange, updateCurrentUserProfile } from "../api";
import ProfileBookings from "../components/profile/ProfileBookings";
import "./ProfilePage.css";

function getAvatarInitials(name, username, email) {
    const source = name || username || email || "";
    const initials = source
        .trim()
        .split(/[\s._-]+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((part) => part[0]?.toUpperCase())
        .join("");

    return initials || <UserRound aria-hidden="true" size={28} />;
}

export default function ProfilePage({ user, onUserUpdated, onLogout, logoutPending }) {
    const [displayName, setDisplayName] = useState(user.displayName || user.username || "");
    const [newEmail, setNewEmail] = useState("");
    const [pendingEmail, setPendingEmail] = useState(user.pendingEmail || "");
    const [notice, setNotice] = useState("");
    const [error, setError] = useState("");
    const [isEditingDisplayName, setIsEditingDisplayName] = useState(false);
    const [profileSaving, setProfileSaving] = useState(false);
    const [emailSubmitting, setEmailSubmitting] = useState(false);
    const [logoutDialogOpen, setLogoutDialogOpen] = useState(false);
    const [logoutError, setLogoutError] = useState("");

    useEffect(() => {
        if (!logoutDialogOpen) return undefined;

        const handleKeyDown = (event) => {
            if (event.key === "Escape" && !logoutPending) {
                setLogoutDialogOpen(false);
            }
        };

        document.addEventListener("keydown", handleKeyDown);
        return () => document.removeEventListener("keydown", handleKeyDown);
    }, [logoutDialogOpen, logoutPending]);

    async function handleSaveProfile(event) {
        event.preventDefault();
        setError("");
        setNotice("");
        setProfileSaving(true);

        try {
            const result = await updateCurrentUserProfile(displayName.trim());
            onUserUpdated(result.user);
            setDisplayName(result.user.displayName);
            setIsEditingDisplayName(false);
            setNotice("Your display name has been updated.");
        } catch (requestError) {
            setError(requestError.message || "Could not update your profile. Please retry.");
        } finally {
            setProfileSaving(false);
        }
    }

    async function handleRequestEmailChange(event) {
        event.preventDefault();
        setError("");
        setNotice("");
        setEmailSubmitting(true);

        try {
            const result = await requestCurrentUserEmailChange(newEmail.trim());
            setPendingEmail(result.pendingEmail);
            setNotice(
                `A confirmation link was sent to ${result.pendingEmail}. Your current email remains active until you confirm it.`,
            );
        } catch (requestError) {
            setError(requestError.message || "Could not request an email change. Please retry.");
        } finally {
            setEmailSubmitting(false);
        }
    }

    async function handleLogout() {
        setLogoutError("");
        const succeeded = await onLogout();
        if (!succeeded) {
            setLogoutError("Could not sign out. Please try again.");
            setLogoutDialogOpen(false);
        }
    }

    const accountName =
        user.displayName ||
        (user.username && !user.username.startsWith("google_")
            ? user.username
            : user.email?.split("@")[0]) ||
        "Rio member";
    const username = user.username?.startsWith("google_") ? "Google account" : user.username;

    return (
        <div className="profile-page">
            <header className="profile-page-header">
                <div>
                    <h1>Profile &amp; settings</h1>
                    <p>Manage your profile and view your ticket history.</p>
                </div>
                <a className="profile-ticket-link" href="#profile-tickets">
                    <Ticket aria-hidden="true" size={15} />
                    My tickets
                </a>
            </header>

            {(notice || error || logoutError) && (
                <div
                    className={`profile-message ${error || logoutError ? "is-error" : ""}`}
                    role={error || logoutError ? "alert" : "status"}
                >
                    {error || logoutError || notice}
                </div>
            )}

            <div className="profile-layout">
                <aside className="profile-sidebar">
                    <section className="profile-identity-card">
                        <div className="profile-identity-heading">
                            <div
                                className="profile-avatar"
                                role="img"
                                aria-label={`${accountName} profile avatar`}
                            >
                                {getAvatarInitials(accountName, user.username, user.email)}
                            </div>
                            <div className="profile-identity-names">
                                <h2>{accountName}</h2>
                                <p>Rio Theaters member</p>
                            </div>
                            <button
                                className="profile-mobile-logout-button"
                                onClick={() => setLogoutDialogOpen(true)}
                                type="button"
                            >
                                <LogOut aria-hidden="true" size={16} />
                                Sign out
                            </button>
                        </div>
                        <dl className="profile-identity-details">
                            <div>
                                <dt>Username</dt>
                                <dd>{username || "\u2014"}</dd>
                            </div>
                            <div>
                                <dt>Email address</dt>
                                <dd>{user.email}</dd>
                            </div>
                        </dl>
                        <span className="profile-role-badge">
                            {user.isAdmin ? "Administrator" : "Customer"}
                        </span>
                    </section>

                    <nav className="profile-section-nav" aria-label="Profile sections">
                        <a href="#personal-details">Personal details</a>
                        <a href="#email-settings">Email address</a>
                        <a href="#profile-tickets">My tickets</a>
                    </nav>

                    <button
                        className="profile-logout-button"
                        onClick={() => setLogoutDialogOpen(true)}
                        type="button"
                    >
                        <LogOut aria-hidden="true" size={16} />
                        Sign out
                    </button>
                </aside>

                <div className="profile-content">
                    <section
                        className="profile-panel"
                        id="personal-details"
                        aria-labelledby="personal-details-heading"
                    >
                        <div className="profile-panel-heading">
                            <h2 id="personal-details-heading">Personal details</h2>
                            <p>Update the name shown on your Rio Theaters profile.</p>
                        </div>
                        {isEditingDisplayName ? (
                            <form className="profile-form" onSubmit={handleSaveProfile}>
                                <label htmlFor="profile-display-name">Display name</label>
                                <input
                                    autoComplete="nickname"
                                    disabled={profileSaving}
                                    id="profile-display-name"
                                    maxLength={50}
                                    onChange={(event) => setDisplayName(event.target.value)}
                                    required
                                    value={displayName}
                                />
                                <div className="profile-form-footer">
                                    <span>Changes apply after you save.</span>
                                    <button disabled={profileSaving} type="submit">
                                        {profileSaving ? "Saving\u2026" : "Save changes"}
                                    </button>
                                </div>
                            </form>
                        ) : (
                            <div className="profile-form">
                                <label htmlFor="profile-display-name">Display name</label>
                                <input
                                    autoComplete="nickname"
                                    disabled
                                    id="profile-display-name"
                                    maxLength={50}
                                    value={displayName}
                                />
                                <div className="profile-form-footer">
                                    <span>Your display name is shown on your profile.</span>
                                    <button
                                        onClick={() => {
                                            setError("");
                                            setNotice("");
                                            setIsEditingDisplayName(true);
                                        }}
                                        type="button"
                                    >
                                        Edit nickname
                                    </button>
                                </div>
                            </div>
                        )}
                    </section>

                    <section
                        className="profile-panel"
                        id="email-settings"
                        aria-labelledby="email-settings-heading"
                    >
                        <div className="profile-panel-heading">
                            <h2 id="email-settings-heading">Email address</h2>
                            <p>
                                Your current address remains active until the new one is confirmed.
                            </p>
                        </div>
                        <div className="profile-current-email">
                            <div>
                                <span>Current email</span>
                                <strong>{user.email}</strong>
                            </div>
                            <span className="profile-email-status">
                                <MailCheck aria-hidden="true" size={15} />
                                {user.emailVerified ? "Verified" : "Not verified"}
                            </span>
                        </div>
                        {pendingEmail && (
                            <p className="profile-pending-email">
                                Confirmation pending for <strong>{pendingEmail}</strong>. You can
                                request another link after the resend cooldown.
                            </p>
                        )}
                        <form className="profile-form" onSubmit={handleRequestEmailChange}>
                            <label htmlFor="profile-new-email">New email address</label>
                            <input
                                autoComplete="email"
                                id="profile-new-email"
                                maxLength={255}
                                onChange={(event) => setNewEmail(event.target.value)}
                                required
                                type="email"
                                value={newEmail}
                            />
                            <div className="profile-form-footer">
                                <span>A confirmation link will be sent to the new address.</span>
                                <button disabled={emailSubmitting} type="submit">
                                    {emailSubmitting
                                        ? "Sending\u2026"
                                        : pendingEmail === newEmail.trim()
                                          ? "Resend confirmation"
                                          : "Send confirmation"}
                                </button>
                            </div>
                        </form>
                    </section>

                    <ProfileBookings key={user.id ?? user.email} user={user} />
                </div>
            </div>

            {logoutDialogOpen && (
                <div
                    className="profile-dialog-backdrop"
                    onMouseDown={(event) => {
                        if (event.target === event.currentTarget && !logoutPending) {
                            setLogoutDialogOpen(false);
                        }
                    }}
                >
                    <section
                        aria-labelledby="profile-logout-title"
                        aria-modal="true"
                        className="profile-logout-dialog"
                        role="dialog"
                    >
                        <h2 id="profile-logout-title">Sign out?</h2>
                        <p>Are you sure you want to sign out of your Rio Theaters account?</p>
                        <div className="profile-dialog-actions">
                            <button
                                disabled={logoutPending}
                                onClick={() => setLogoutDialogOpen(false)}
                                type="button"
                            >
                                Cancel
                            </button>
                            <button
                                className="is-primary"
                                disabled={logoutPending}
                                onClick={handleLogout}
                                type="button"
                            >
                                {logoutPending ? "Signing out\u2026" : "Sign out"}
                            </button>
                        </div>
                    </section>
                </div>
            )}
        </div>
    );
}
