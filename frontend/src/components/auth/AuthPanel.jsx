import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { fetchNowShowingMovies } from "../../api";
import "./AuthPanel.css";

function GoogleMark() {
  return (
    <svg
      className="google-mark"
      viewBox="0 0 48 48"
      aria-hidden="true"
      focusable="false"
    >
      <path
        fill="#4285F4"
        d="M43.6 24.5c0-1.4-.1-2.8-.4-4.1H24v7.8h11a9.4 9.4 0 0 1-4.1 6.2v5.1h6.7c3.9-3.6 6-8.8 6-15Z"
      />
      <path
        fill="#34A853"
        d="M24 44c5.5 0 10.1-1.8 13.5-4.8l-6.7-5.1c-1.8 1.2-4.1 2-6.8 2-5.2 0-9.6-3.5-11.2-8.2H5.9v5.2A20 20 0 0 0 24 44Z"
      />
      <path
        fill="#FBBC05"
        d="M12.8 27.9a12 12 0 0 1 0-7.8v-5.2H5.9a20 20 0 0 0 0 18.2l6.9-5.2Z"
      />
      <path
        fill="#EA4335"
        d="M24 11.9c3 0 5.7 1 7.8 3.1l5.9-5.9A19.7 19.7 0 0 0 24 4 20 20 0 0 0 5.9 14.9l6.9 5.2c1.6-4.7 6-8.2 11.2-8.2Z"
      />
    </svg>
  );
}

export default function AuthPanel({ mode, onAuthenticated }) {
  const isRegistration = mode === "register";
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const hasGoogleAccountConflict =
    !isRegistration &&
    searchParams.get("authError") === "google-account-exists";
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [registrationConflict, setRegistrationConflict] = useState(false);
  const [verificationRequired, setVerificationRequired] = useState(false);
  const [unverifiedEmail, setUnverifiedEmail] = useState("");
  const [featureMovies, setFeatureMovies] = useState([]);
  const [featureMovieIndex, setFeatureMovieIndex] = useState(0);
  const [featureMoviesLoading, setFeatureMoviesLoading] = useState(true);
  const [featureMoviesUnavailable, setFeatureMoviesUnavailable] =
    useState(false);
  const [failedPosterUrls, setFailedPosterUrls] = useState(() => new Set());
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);
  const [isDesktopLayout, setIsDesktopLayout] = useState(false);
  const featureMovie = featureMovies[featureMovieIndex];
  const verificationEmail = isRegistration
    ? email
    : identifier.includes("@")
      ? identifier
      : unverifiedEmail;
  const normalizedPassword = password.normalize("NFKC");
  const passwordRequirements = [
    {
      label: "12 to 128 characters",
      met: password.length >= 12 && password.length <= 128,
    },
    {
      label: "At least one uppercase letter",
      met: /\p{Lu}/u.test(normalizedPassword),
    },
    {
      label: "At least one lowercase letter",
      met: /\p{Ll}/u.test(normalizedPassword),
    },
    { label: "At least one number", met: /\p{Nd}/u.test(normalizedPassword) },
    {
      label: "At least one symbol",
      met: /[\p{P}\p{S}]/u.test(normalizedPassword),
    },
  ];

  useEffect(() => {
    let active = true;

    fetchNowShowingMovies()
      .then((movies) => {
        if (!Array.isArray(movies)) {
          throw new Error("Movie catalogue returned an invalid response.");
        }

        const validMovies = movies.filter(
          (movie) =>
            movie &&
            typeof movie.title === "string" &&
            movie.title.trim().length > 0,
        );

        if (active) setFeatureMovies(validMovies);
      })
      .catch(() => {
        if (active) setFeatureMoviesUnavailable(true);
      })
      .finally(() => {
        if (active) setFeatureMoviesLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const motionPreference = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    );
    const desktopPreference = window.matchMedia("(min-width: 900px)");
    const updateMotionPreference = () => {
      setPrefersReducedMotion(motionPreference.matches);
    };
    const updateDesktopLayout = () => {
      setIsDesktopLayout(desktopPreference.matches);
    };

    updateMotionPreference();
    updateDesktopLayout();
    motionPreference.addEventListener("change", updateMotionPreference);
    desktopPreference.addEventListener("change", updateDesktopLayout);
    return () => {
      motionPreference.removeEventListener("change", updateMotionPreference);
      desktopPreference.removeEventListener("change", updateDesktopLayout);
    };
  }, []);

  useEffect(() => {
    if (featureMovies.length < 2 || prefersReducedMotion || !isDesktopLayout) {
      return undefined;
    }

    const timerId = window.setInterval(() => {
      setFeatureMovieIndex(
        (currentIndex) => (currentIndex + 1) % featureMovies.length,
      );
    }, 5000);

    return () => window.clearInterval(timerId);
  }, [featureMovies.length, isDesktopLayout, prefersReducedMotion]);

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");
    setRegistrationConflict(false);
    setIsSubmitting(true);

    const endpoint = isRegistration ? "/api/auth/register" : "/api/auth/login";
    const body = isRegistration
      ? { username, email, password }
      : { identifier, password };

    try {
      const response = await fetch(endpoint, {
        method: "POST",
        credentials: "same-origin",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      });
      const result = await response.json().catch(() => ({}));

      if (!response.ok) {
        setRegistrationConflict(isRegistration && response.status === 409);
        if (
          result.code === "EMAIL_VERIFICATION_REQUIRED" ||
          result.code === "VERIFICATION_EMAIL_FAILED"
        ) {
          setVerificationRequired(true);
          setUnverifiedEmail(
            typeof result.email === "string" ? result.email : "",
          );
        } else {
          setVerificationRequired(false);
          setUnverifiedEmail("");
        }
        throw new Error(
          typeof result.error === "string"
            ? result.error
            : "Could not authenticate. Please try again.",
        );
      }

      if (isRegistration && response.status === 202) {
        navigate("/verify-email", {
          state: { email, registrationPending: true },
        });
        return;
      }

      if (!result.user) {
        throw new Error(
          "Authentication succeeded, but the user profile was missing.",
        );
      }

      onAuthenticated(result.user);
      navigate("/");
    } catch (requestError) {
      setError(
        requestError.message || "Could not reach the authentication service.",
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="auth-page">
      <section className="auth-card" aria-labelledby="auth-heading">
        <aside
          className="auth-feature-panel"
          aria-labelledby="auth-feature-heading"
        >
          <div className="auth-feature-copy">
            <p className="auth-feature-eyebrow">THE RIO EXPERIENCE</p>
            <h2 id="auth-feature-heading">
              Your next great movie night starts here.
            </h2>
            <p className="auth-feature-description">
              Find your film, choose your seat and keep every ticket in one
              place.
            </p>
          </div>
          {featureMovie?.posterUrl &&
            !failedPosterUrls.has(featureMovie.posterUrl) && (
              <img
                key={
                  featureMovie.imdbId || featureMovie.id || featureMovie.title
                }
                alt=""
                aria-hidden="true"
                className="auth-feature-poster"
                onError={() =>
                  setFailedPosterUrls((failedUrls) =>
                    new Set(failedUrls).add(featureMovie.posterUrl),
                  )
                }
                src={featureMovie.posterUrl}
              />
            )}
          <div className="auth-feature-caption" aria-live="polite">
            <span>NOW SHOWING AT RIO</span>
            {featureMoviesLoading ? (
              <p>Loading movie highlights…</p>
            ) : featureMovie ? (
              <p>
                {featureMovie.title}
                {featureMovie.releaseYear
                  ? ` (${featureMovie.releaseYear})`
                  : ""}
              </p>
            ) : (
              <p role={featureMoviesUnavailable ? "alert" : undefined}>
                {featureMoviesUnavailable
                  ? "Movie highlights are currently unavailable."
                  : "No movies with upcoming screenings are available yet."}
              </p>
            )}
          </div>
        </aside>

        <div className="auth-form-panel">
          <p className="auth-eyebrow">RIO THEATERS</p>
          <h1 id="auth-heading">
            {isRegistration ? "Create your account" : "Sign in to Rio"}
          </h1>
          <p className="auth-intro">
            {isRegistration
              ? "Create an account to keep your cinema experience in one place."
              : "Sign in to continue to your Rio Theaters account."}
          </p>
          {hasGoogleAccountConflict && (
            <p className="auth-notice" role="status">
              Google sign-in found an existing Rio account for this email. For
              your security, Google is not linked automatically. Sign in below
              with that account's username or email and password. If the account
              is unverified, you can request a verification link after
              submitting your password.
            </p>
          )}

          <form className="auth-form" onSubmit={handleSubmit}>
            {isRegistration ? (
              <>
                <label htmlFor="auth-username">Username</label>
                <input
                  autoComplete="username"
                  id="auth-username"
                  maxLength={50}
                  onChange={(event) => setUsername(event.target.value)}
                  required
                  value={username}
                />
                <label htmlFor="auth-email">Email</label>
                <input
                  autoComplete="email"
                  id="auth-email"
                  maxLength={255}
                  onChange={(event) => setEmail(event.target.value)}
                  required
                  type="email"
                  value={email}
                />
              </>
            ) : (
              <>
                <label htmlFor="auth-identifier">Username or email</label>
                <input
                  autoComplete="username"
                  id="auth-identifier"
                  maxLength={255}
                  onChange={(event) => setIdentifier(event.target.value)}
                  required
                  value={identifier}
                />
              </>
            )}

            <label htmlFor="auth-password">Password</label>
            <input
              autoComplete={
                isRegistration ? "new-password" : "current-password"
              }
              id="auth-password"
              maxLength={128}
              minLength={isRegistration ? 12 : undefined}
              onChange={(event) => setPassword(event.target.value)}
              aria-describedby={
                isRegistration
                  ? "auth-password-hint auth-password-common-hint"
                  : undefined
              }
              required
              type="password"
              value={password}
            />
            {isRegistration && (
              <>
                <ul
                  className="auth-password-requirements"
                  id="auth-password-hint"
                >
                  {passwordRequirements.map(({ label, met }) => (
                    <li className={met ? "is-met" : ""} key={label}>
                      {label}
                    </li>
                  ))}
                </ul>
                <p
                  className="auth-password-hint"
                  id="auth-password-common-hint"
                >
                  Common and predictable passwords are not allowed.
                </p>
              </>
            )}

            {error && (
              <p className="auth-error" role="alert">
                {error}
              </p>
            )}
            {registrationConflict && (
              <p className="auth-helper">
                Already registered?{" "}
                <Link to="/login">Sign in to your account</Link>.
              </p>
            )}
            {verificationRequired && (
              <p className="auth-error">
                {verificationEmail.trim().includes("@") ? (
                  <Link
                    to="/verify-email"
                    state={{ email: verificationEmail.trim() }}
                  >
                    Request a verification email
                  </Link>
                ) : (
                  "Use your email address to request another verification link."
                )}
              </p>
            )}

            <button
              className="auth-submit-button"
              disabled={isSubmitting}
              type="submit"
            >
              {isSubmitting
                ? "Please wait…"
                : isRegistration
                  ? "Create account"
                  : "Sign in"}
            </button>
          </form>

          <div className="auth-divider" aria-hidden="true">
            <span>or</span>
          </div>

          <a className="google-auth-button" href="/api/auth/google">
            <GoogleMark />
            <span>
              {isRegistration ? "Sign up with Google" : "Continue with Google"}
            </span>
          </a>

          <p className="auth-switch">
            {isRegistration ? "Already have an account? " : "New to Rio? "}
            <Link to={isRegistration ? "/login" : "/register"}>
              {isRegistration ? "Sign in" : "Create an account"}
            </Link>
          </p>
        </div>
      </section>
    </div>
  );
}
