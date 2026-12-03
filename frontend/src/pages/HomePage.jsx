import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Search, MapPin, ArrowUpRight } from "lucide-react";
import { apiRequest } from "../api";
import rioLogo from "../assets/rio-logo.png";
import "./HomePage.css";

export default function HomePage({ isLoggedIn, nickname }) {
    const [searchTerm, setSearchTerm] = useState("");
    const [featuredMovies, setFeaturedMovies] = useState([]);
    const [isLoadingMovies, setIsLoadingMovies] = useState(true);
    const [moviesError, setMoviesError] = useState("");
    const [theatres, setTheatres] = useState([]);
    const [isLoadingTheatres, setIsLoadingTheatres] = useState(true);
    const [theatresError, setTheatresError] = useState("");
    const navigate = useNavigate();

    useEffect(() => {
        const controller = new AbortController();

        async function loadFeaturedMovies() {
            try {
                const response = await fetch("/api/movies?page=1&limit=8", {
                    signal: controller.signal,
                });
                const data = await response.json();

                if (!response.ok) {
                    throw new Error(
                        data.error?.message || "Could not load movies. Please try again later.",
                    );
                }

                if (!Array.isArray(data.items)) {
                    throw new Error("Could not load movies. Please try again later.");
                }

                const hasInvalidMovie = data.items.some(
                    (m) =>
                        !m ||
                        typeof m !== "object" ||
                        !m.title ||
                        !Number.isSafeInteger(m.id) ||
                        m.id <= 0,
                );

                if (hasInvalidMovie) {
                    throw new Error("Could not load movies. Please try again later.");
                }

                setFeaturedMovies(data.items.slice(0, 8));
            } catch (error) {
                if (error.name !== "AbortError") {
                    setMoviesError("Could not load movies. Please try again later.");
                }
            } finally {
                if (!controller.signal.aborted) {
                    setIsLoadingMovies(false);
                }
            }
        }

        loadFeaturedMovies();
        return () => controller.abort();
    }, []);

    useEffect(() => {
        const controller = new AbortController();

        async function loadTheatres() {
            try {
                const data = await apiRequest("/api/theatres", {
                    signal: controller.signal,
                });

                if (!Array.isArray(data)) {
                    throw new Error("Could not load theatres. Please try again later.");
                }

                const hasInvalidTheatre = data.some(
                    (t) =>
                        !t ||
                        typeof t !== "object" ||
                        !t.name ||
                        !t.city ||
                        !t.address ||
                        !Number.isSafeInteger(t.id) ||
                        t.id <= 0,
                );

                if (hasInvalidTheatre) {
                    throw new Error("Could not load theatres. Please try again later.");
                }

                setTheatres(data);
            } catch (error) {
                if (error.name !== "AbortError") {
                    setTheatresError("Could not load theatres. Please try again later.");
                }
            } finally {
                if (!controller.signal.aborted) {
                    setIsLoadingTheatres(false);
                }
            }
        }

        loadTheatres();
        return () => controller.abort();
    }, []);

    const handleSearch = (e) => {
        if (e.key === "Enter" || e.type === "click") {
            const cleanedSearch = searchTerm.trim().toLowerCase();

            if (cleanedSearch) {
                // Safely encode special characters like &, #, and +
                navigate(`/explore?search=${encodeURIComponent(cleanedSearch)}`);
            }
        }
    };

    return (
        <div className="home-container">
            {/* Mobile Header */}
            {isLoggedIn && (
                <header className="home-header mobile-only">
                    <div className="header-text">
                        <span className="greeting">Welcome Back,</span>
                        <h1 className="username">{nickname}</h1>
                    </div>
                    <div className="avatar">
                        <img src="https://i.pravatar.cc/150?img=12" alt="Profile avatar" />
                    </div>
                </header>
            )}

            {/* Mobile Search Bar */}
            <div className="search-bar mobile-only">
                <Search
                    size={18}
                    className="search-icon"
                    onClick={handleSearch}
                    style={{ cursor: "pointer" }}
                />
                <input
                    type="text"
                    placeholder="Search your favourite movie"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    onKeyDown={handleSearch}
                />
            </div>

            {/* Desktop Greeting */}
            {isLoggedIn && (
                <div className="desktop-greeting desktop-only">
                    <span className="greeting">Welcome Back,</span>
                    <h1 className="username">{nickname}</h1>
                </div>
            )}

            {/* Featured Movies Section */}
            <section className="section-coming-soon">
                <div className="section-header">
                    <h2 className="section-title">Featured Movies</h2>
                    {/* Explore button for desktop */}
                    <button className="btn-explore-top" onClick={() => navigate("/explore")}>
                        Explore movies <ArrowUpRight size={16} />
                    </button>
                </div>

                <div className="coming-soon-carousel">
                    {isLoadingMovies && <p role="status">Loading movies…</p>}
                    {!isLoadingMovies && moviesError && <p role="alert">{moviesError}</p>}
                    {!isLoadingMovies && !moviesError && featuredMovies.length === 0 && (
                        <p role="status">No movies available.</p>
                    )}
                    {!isLoadingMovies &&
                        !moviesError &&
                        featuredMovies.map((movie) => (
                            <div
                                className="movie-card-coming"
                                key={movie.id}
                                onClick={() => navigate(`/details/${movie.id}`)}
                            >
                                <div className="poster-wrapper">
                                    {movie.posterUrl && (
                                        <img
                                            src={movie.posterUrl}
                                            alt={`${movie.title} (${movie.releaseYear ?? "N/A"}) poster`}
                                            className="poster-img"
                                        />
                                    )}
                                </div>
                                <div className="movie-card-footer">
                                    <div>
                                        <h3 className="movie-title">{movie.title}</h3>
                                        <span className="release-date">
                                            {movie.releaseYear ?? ""}
                                        </span>
                                    </div>
                                </div>
                            </div>
                        ))}
                </div>
            </section>

            {/* Rio Movie Theaters Section */}
            <section className="section-cinemas">
                <div className="section-header">
                    <h2 className="section-title">Rio Movie Theaters</h2>
                    <span className="see-details">
                        See details <ArrowUpRight size={14} />
                    </span>
                </div>

                <div className="cinema-list">
                    {isLoadingTheatres && <p role="status">Loading theatres…</p>}
                    {!isLoadingTheatres && theatresError && <p role="alert">{theatresError}</p>}
                    {!isLoadingTheatres && !theatresError && theatres.length === 0 && (
                        <p role="status">No theatres available.</p>
                    )}
                    {!isLoadingTheatres &&
                        !theatresError &&
                        theatres.map((theatre) => (
                            <div className="cinema-card" key={theatre.id}>
                                <div className="cinema-logo">
                                    <img
                                        src={rioLogo}
                                        alt="Rio Cinema Logo"
                                        className="real-logo-img"
                                    />
                                </div>
                                <div className="cinema-info">
                                    <div className="cinema-location-info">
                                        <MapPin size={12} color="var(--text-muted-dark)" />
                                        <span className="cinema-distance">{theatre.city}</span>
                                    </div>
                                    <h4 className="cinema-name">{theatre.name}</h4>
                                    <p className="cinema-status">{theatre.address}</p>
                                </div>
                                <div className="cinema-card-right">
                                    {Array.isArray(theatre.rooms) && (
                                        <span className="cinema-rating">
                                            {theatre.rooms.length}{" "}
                                            {theatre.rooms.length === 1 ? "room" : "rooms"}
                                        </span>
                                    )}
                                    <ArrowUpRight size={16} className="card-arrow desktop-only" />
                                </div>
                            </div>
                        ))}
                </div>
            </section>
        </div>
    );
}
