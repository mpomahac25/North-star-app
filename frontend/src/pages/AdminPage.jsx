import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Search } from "lucide-react";
import {
    createAdminRoom,
    createAdminScreening,
    createAdminTheatre,
    deleteAdminRoom,
    deleteAdminScreening,
    deleteAdminTheatre,
    fetchAdminDashboardInitialData,
    fetchAdminLibraryMovies,
    fetchAdminStoredMovie,
    importMovieFromOmdb,
    searchAdminOmdbMovies,
    updateAdminRoom,
    updateAdminScreening,
    updateAdminTheatre,
} from "../api";
import { formatDate } from "../utils/dateFormat";
import "./AdminPage.css";

const MOVIE_PAGE_SIZE = 20;

function formatCurrency(amount) {
    return `€${Number(amount).toLocaleString("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    })}`;
}

function formatDateLabel(isoDate) {
    return formatDate(isoDate) || isoDate;
}

function getLocalIsoDate(daysOffset = 0) {
    const date = new Date();
    date.setDate(date.getDate() + daysOffset);
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
}

function calculateShowtimeSchedule(startTime) {
    const [hoursStr, minsStr] = (startTime || "18:00").split(":");
    const movieMinutes = Number(hoursStr) * 60 + Number(minsStr);

    if (Number.isNaN(movieMinutes)) {
        return { doors: "17:33", ads: "17:48", movie: "18:00" };
    }

    const formatMinutes = (total) => {
        const normalized = ((total % 1440) + 1440) % 1440;
        const hh = String(Math.floor(normalized / 60)).padStart(2, "0");
        const mm = String(normalized % 60).padStart(2, "0");
        return `${hh}:${mm}`;
    };

    return {
        doors: formatMinutes(movieMinutes - 27),
        ads: formatMinutes(movieMinutes - 12),
        movie: formatMinutes(movieMinutes),
    };
}

export default function AdminPage() {
    const [activeSection, setActiveSection] = useState("sales");

    const [theatres, setTheatres] = useState([]);
    const [libraryMovies, setLibraryMovies] = useState([]);
    const [movieQuery, setMovieQuery] = useState("");
    const [moviePage, setMoviePage] = useState(1);
    const [movieTotal, setMovieTotal] = useState(0);
    const [movieRevision, setMovieRevision] = useState(0);
    const [isLoadingLibrary, setIsLoadingLibrary] = useState(true);
    const [libraryError, setLibraryError] = useState("");
    const [omdbCatalog, setOmdbCatalog] = useState([]);
    const [salesScreenings, setSalesScreenings] = useState([]);
    const [scheduledScreenings, setScheduledScreenings] = useState([]);
    const [isLoading, setIsLoading] = useState(true);
    const [statusBanner, setStatusBanner] = useState("");

    // Automatically dismiss info banner after 30 seconds
    useEffect(() => {
        if (!statusBanner) return;

        const timeout = setTimeout(() => {
            setStatusBanner("");
        }, 30000);

        return () => clearTimeout(timeout);
    }, [statusBanner]);

    // Section 1 filters
    const [locationFilter, setLocationFilter] = useState("All Locations");
    const [dateFilter, setDateFilter] = useState("today");

    // Section 2A: OMDb import
    const [omdbQuery, setOmdbQuery] = useState("");
    const [previewLookup, setPreviewLookup] = useState(null);
    const [isImportingMovie, setIsImportingMovie] = useState(false);

    // Section 2B: Schedule screening form
    const [editingScreeningId, setEditingScreeningId] = useState(null);
    const [isSubmittingScreening, setIsSubmittingScreening] = useState(false);
    const [selectedMovie, setSelectedMovie] = useState(null);
    const selectedMovieId = selectedMovie?.id ?? "";
    const [selectedLocation, setSelectedLocation] = useState("");
    const [selectedRoomId, setSelectedRoomId] = useState(null);
    const [screeningDate, setScreeningDate] = useState(() => getLocalIsoDate(0));
    const [screeningStartTime, setScreeningStartTime] = useState("18:00");

    // Section 2C: Theatre & Room CRUD
    const [editingTheatreId, setEditingTheatreId] = useState(null);
    const [theatreNameInput, setTheatreNameInput] = useState("");
    const [theatreCityInput, setTheatreCityInput] = useState("");
    const [theatreAddressInput, setTheatreAddressInput] = useState("");
    const [isSubmittingTheatre, setIsSubmittingTheatre] = useState(false);

    const [roomDrafts, setRoomDrafts] = useState({});
    const [editingRoomId, setEditingRoomId] = useState(null);
    const [submittingRoomTheatreId, setSubmittingRoomTheatreId] = useState(null);

    const salesRef = useRef(null);
    const moviesRef = useRef(null);
    const scheduleFormRef = useRef(null);

    const todayIso = getLocalIsoDate(0);
    const tomorrowIso = getLocalIsoDate(1);

    const syncSelectedLocationAndRoom = (nextTheatres, preferredCity, preferredRoomId = null) => {
        if (!Array.isArray(nextTheatres) || nextTheatres.length === 0) {
            setSelectedLocation("");
            setSelectedRoomId(null);
            return;
        }

        const city = nextTheatres.some((t) => t.city === preferredCity)
            ? preferredCity
            : nextTheatres[0].city;

        const rooms = nextTheatres.filter((t) => t.city === city).flatMap((t) => t.rooms || []);

        const preferredRoom = rooms.find((room) => room.id === Number(preferredRoomId));

        setSelectedLocation(city);
        setSelectedRoomId(preferredRoom?.id ?? rooms[0]?.id ?? null);
    };

    useEffect(() => {
        let isMounted = true;

        async function loadAdminData() {
            try {
                const data = await fetchAdminDashboardInitialData();
                if (!isMounted) return;

                setTheatres(data.theatres);
                setOmdbCatalog(data.omdbCatalog);
                setSalesScreenings(data.salesScreenings);
                setScheduledScreenings(data.scheduledScreenings);

                syncSelectedLocationAndRoom(data.theatres, "Oulu");
            } finally {
                if (isMounted) {
                    setIsLoading(false);
                }
            }
        }

        loadAdminData();
        return () => {
            isMounted = false;
        };
    }, []);

    useEffect(() => {
        const controller = new AbortController();
        const timer = setTimeout(async () => {
            try {
                const data = await fetchAdminLibraryMovies(
                    { query: movieQuery, page: moviePage, limit: MOVIE_PAGE_SIZE },
                    controller.signal,
                );
                if (controller.signal.aborted) return;
                if (!Array.isArray(data?.items) || !Number.isInteger(data.total)) {
                    throw new Error("Could not load Rio movie library.");
                }

                setLibraryMovies(data.items);
                setMovieTotal(data.total);
                setSelectedMovie((current) => current ?? data.items[0] ?? null);
                setLibraryError("");
            } catch (error) {
                if (controller.signal.aborted) return;
                setLibraryMovies([]);
                setMovieTotal(0);
                setLibraryError(error.message || "Could not load Rio movie library.");
            } finally {
                if (!controller.signal.aborted) setIsLoadingLibrary(false);
            }
        }, movieQuery ? 350 : 0);

        return () => {
            clearTimeout(timer);
            controller.abort();
        };
    }, [movieQuery, moviePage, movieRevision]);

    const movieTotalPages = Math.ceil(movieTotal / MOVIE_PAGE_SIZE);
    const movieOptions =
        selectedMovie && !libraryMovies.some((movie) => movie.id === selectedMovieId)
            ? [selectedMovie, ...libraryMovies]
            : libraryMovies;

    const handleMovieQueryChange = (query) => {
        setMovieQuery(query);
        setMoviePage(1);
        setIsLoadingLibrary(true);
    };

    const handleMoviePageChange = (page) => {
        setMoviePage(page);
        setIsLoadingLibrary(true);
    };

    useEffect(() => {
        const handleScroll = () => {
            const moviesEl = moviesRef.current;
            if (!moviesEl) return;

            const rect = moviesEl.getBoundingClientRect();
            if (rect.top <= 220) {
                setActiveSection("movies");
            } else {
                setActiveSection("sales");
            }
        };

        window.addEventListener("scroll", handleScroll, { passive: true });
        return () => window.removeEventListener("scroll", handleScroll);
    }, []);

    const locationOptions = useMemo(() => {
        const seen = new Set();
        const cities = [];
        for (const t of theatres) {
            if (t.city && !seen.has(t.city)) {
                seen.add(t.city);
                cities.push(t.city);
            }
        }
        return cities;
    }, [theatres]);

    const availableRoomsForSelectedLocation = useMemo(() => {
        return theatres
            .filter((theatre) => theatre.city === selectedLocation)
            .flatMap((theatre) =>
                (theatre.rooms || []).map((room) => ({
                    ...room,
                    theatreName: theatre.name,
                })),
            );
    }, [theatres, selectedLocation]);

    const handleSelectLocation = (city) => {
        const matchingRooms = theatres
            .filter((theatre) => theatre.city === city)
            .flatMap((theatre) => theatre.rooms || []);

        setSelectedLocation(city);

        setSelectedRoomId((currentRoomId) => {
            const exists = matchingRooms.some((room) => room.id === currentRoomId);

            return exists ? currentRoomId : (matchingRooms[0]?.id ?? null);
        });
    };

    const scrollToSection = (sectionKey) => {
        setActiveSection(sectionKey);
        const targetRef = sectionKey === "sales" ? salesRef : moviesRef;
        targetRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    };

    const filteredSales = useMemo(() => {
        return salesScreenings.filter((item) => {
            const matchesLocation =
                locationFilter === "All Locations" || item.city === locationFilter;
            const matchesDate = dateFilter === "all" || item.dateKey === dateFilter;
            return matchesLocation && matchesDate;
        });
    }, [salesScreenings, locationFilter, dateFilter]);

    const salesMetrics = useMemo(() => {
        const totalRevenue = filteredSales.reduce((sum, s) => sum + s.revenue, 0);
        const totalSeats = filteredSales.reduce((sum, s) => sum + s.seatsSold, 0);

        const breakdownCities = locationOptions.length > 0 ? locationOptions : ["Oulu", "Tampere"];

        const byCity = breakdownCities.map((city) => {
            const citySales = filteredSales.filter((s) => s.city === city);
            return {
                city,
                revenue: citySales.reduce((sum, s) => sum + s.revenue, 0),
                seats: citySales.reduce((sum, s) => sum + s.seatsSold, 0),
            };
        });

        return {
            totalRevenue,
            totalSeats,
            byCity,
        };
    }, [filteredSales, locationOptions]);

    const [remoteSearch, setRemoteSearch] = useState({
        query: "",
        items: [],
        loading: false,
    });

    const cleanedOmdbQuery = omdbQuery.trim();

    const hasLocalOmdbMatch = useMemo(() => {
        if (!cleanedOmdbQuery) return false;
        const lower = cleanedOmdbQuery.toLowerCase();
        return omdbCatalog.some(
            (movie) =>
                movie.title.toLowerCase().includes(lower) ||
                (movie.imdbId && movie.imdbId.toLowerCase().includes(lower)),
        );
    }, [omdbCatalog, cleanedOmdbQuery]);

    useEffect(() => {
        if (cleanedOmdbQuery.length < 2 || hasLocalOmdbMatch) {
            return;
        }

        let cancelled = false;

        const timer = setTimeout(async () => {
            setRemoteSearch({ query: cleanedOmdbQuery, items: [], loading: true });
            try {
                const results = await searchAdminOmdbMovies(cleanedOmdbQuery);
                if (!cancelled) {
                    setRemoteSearch({ query: cleanedOmdbQuery, items: results, loading: false });
                }
            } catch {
                if (!cancelled) {
                    setRemoteSearch({ query: cleanedOmdbQuery, items: [], loading: false });
                }
            }
        }, 350);

        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [cleanedOmdbQuery, hasLocalOmdbMatch]);

    const isSearchingOmdb =
        cleanedOmdbQuery.length >= 2 &&
        !hasLocalOmdbMatch &&
        (remoteSearch.query !== cleanedOmdbQuery || remoteSearch.loading);

    const previewMovie = useMemo(() => {
        if (!cleanedOmdbQuery) {
            return omdbCatalog[0] || null;
        }

        const lower = cleanedOmdbQuery.toLowerCase();
        const localMatch = omdbCatalog.find(
            (movie) =>
                movie.title.toLowerCase().includes(lower) ||
                (movie.imdbId && movie.imdbId.toLowerCase().includes(lower)),
        );

        if (localMatch) return localMatch;
        if (remoteSearch.query === cleanedOmdbQuery) {
            return remoteSearch.items[0] || null;
        }
        return null;
    }, [omdbCatalog, cleanedOmdbQuery, remoteSearch]);

    const previewImdbId = previewMovie?.imdbId || "";
    const currentPreviewLookup = previewLookup?.imdbId === previewImdbId ? previewLookup : null;
    const isCheckingPreview = Boolean(previewImdbId && !currentPreviewLookup);
    const importedPreview = currentPreviewLookup?.movie ?? null;
    const isPreviewAlreadyImported = Boolean(importedPreview);
    const previewStatus = isPreviewAlreadyImported
        ? "In Rio library"
        : isCheckingPreview
          ? "Checking Rio library..."
          : !previewImdbId || currentPreviewLookup?.error
            ? "Library status unknown"
            : "Not imported";

    useEffect(() => {
        if (!previewImdbId) return;

        const controller = new AbortController();

        async function checkStoredMovie() {
            try {
                const movie = await fetchAdminStoredMovie(previewImdbId, controller.signal);
                if (!controller.signal.aborted) {
                    setPreviewLookup({ imdbId: previewImdbId, movie, error: false });
                }
            } catch {
                if (!controller.signal.aborted) {
                    setPreviewLookup({ imdbId: previewImdbId, movie: null, error: true });
                }
            }
        }

        checkStoredMovie();
        return () => controller.abort();
    }, [previewImdbId]);

    const showtimeBreakdown = useMemo(
        () => calculateShowtimeSchedule(screeningStartTime),
        [screeningStartTime],
    );

    const upcomingScreenings = useMemo(
        () => scheduledScreenings.filter((screening) => screening.isUpcoming),
        [scheduledScreenings],
    );

    const isAutoPremiere = useMemo(() => {
        if (!selectedMovieId || !screeningDate || !screeningStartTime) {
            return false;
        }

        const movieId = Number(selectedMovieId);
        const proposedStart = `${screeningDate}T${screeningStartTime}`;

        return !scheduledScreenings.some((screening) => {
            if (screening.movieId !== movieId || screening.id === editingScreeningId) {
                return false;
            }

            const existingStart = `${screening.date}T${screening.startTime}`;

            if (existingStart < proposedStart) {
                return true;
            }

            // If both screenings start simultaneously,
            // the existing screening with the smaller ID wins.
            if (existingStart === proposedStart) {
                return editingScreeningId === null || screening.id < editingScreeningId;
            }

            return false;
        });
    }, [
        scheduledScreenings,
        selectedMovieId,
        editingScreeningId,
        screeningDate,
        screeningStartTime,
    ]);

    const refreshAdminData = async (
        preferredCity = selectedLocation,
        preferredRoomId = selectedRoomId,
    ) => {
        const data = await fetchAdminDashboardInitialData();
        setTheatres(data.theatres);
        setOmdbCatalog(data.omdbCatalog);
        setSalesScreenings(data.salesScreenings);
        setScheduledScreenings(data.scheduledScreenings);
        syncSelectedLocationAndRoom(data.theatres, preferredCity, preferredRoomId);
    };

    const handleImportMovie = async () => {
        if (!previewMovie || isCheckingPreview || isImportingMovie) return;

        if (importedPreview) {
            setSelectedMovie(importedPreview);
            setStatusBanner(`"${previewMovie.title}" is already in your Rio movie library.`);
            return;
        }

        setIsImportingMovie(true);
        try {
            const savedMovie = await importMovieFromOmdb(previewMovie);
            setSelectedMovie(savedMovie);
            setPreviewLookup((current) =>
                current?.imdbId === savedMovie.imdbId
                    ? { imdbId: savedMovie.imdbId, movie: savedMovie, error: false }
                    : current,
            );
            setIsLoadingLibrary(true);
            setMovieRevision((current) => current + 1);
            setStatusBanner(
                !previewImdbId || currentPreviewLookup?.error
                    ? `Saved "${savedMovie.title}" to Rio Database.`
                    : `Imported "${savedMovie.title}" into Rio Database.`,
            );
        } catch (err) {
            setStatusBanner(err.message || "Could not import movie.");
        } finally {
            setIsImportingMovie(false);
        }
    };

    const handleScheduleSubmit = async (e) => {
        e.preventDefault();
        if (isSubmittingScreening) return;

        const chosenMovie = selectedMovie;
        const chosenRoom = availableRoomsForSelectedLocation.find((r) => r.id === selectedRoomId);

        if (!chosenMovie || !selectedLocation || !chosenRoom) {
            setStatusBanner("Select a valid movie, location, and room before scheduling.");
            return;
        }

        const payload = {
            movieId: chosenMovie.id,
            roomId: chosenRoom.id,
            date: screeningDate,
            startTime: screeningStartTime,
        };

        setIsSubmittingScreening(true);
        try {
            if (editingScreeningId !== null) {
                await updateAdminScreening(editingScreeningId, payload);
                await refreshAdminData();
                setEditingScreeningId(null);
                setStatusBanner(
                    `Updated screening for "${chosenMovie.title}" in ${selectedLocation} (${chosenRoom.name}). Seat #1 remains reserved for owner.`,
                );
            } else {
                await createAdminScreening(payload);
                await refreshAdminData();
                setStatusBanner(
                    `Scheduled "${chosenMovie.title}" in ${selectedLocation} (${chosenRoom.name}) at ${screeningStartTime}. Seat #1 permanently reserved for owner.`,
                );
            }
        } catch (err) {
            setStatusBanner(err.message || "Could not save screening.");
        } finally {
            setIsSubmittingScreening(false);
        }
    };

    const handleEditScreening = (screening) => {
        setEditingScreeningId(screening.id);
        setSelectedMovie(
            movieOptions.find((movie) => movie.id === screening.movieId) ?? {
                id: screening.movieId,
                title: screening.movieTitle,
            },
        );
        setSelectedLocation(screening.city);
        setSelectedRoomId(screening.roomId);
        setScreeningDate(screening.date);
        setScreeningStartTime(screening.startTime);
        scheduleFormRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    };

    const handleDeleteScreening = async (id, title) => {
        try {
            await deleteAdminScreening(id);
            await refreshAdminData();
            if (editingScreeningId === id) {
                setEditingScreeningId(null);
            }
            setStatusBanner(`Removed screening for "${title}".`);
        } catch (err) {
            setStatusBanner(err.message || "Could not delete screening.");
        }
    };

    const handleCancelEdit = () => {
        setEditingScreeningId(null);
        setScreeningDate(getLocalIsoDate(0));
    };

    const handleTheatreSubmit = async (e) => {
        e.preventDefault();
        if (isSubmittingTheatre) return;

        const payload = {
            name: theatreNameInput.trim(),
            city: theatreCityInput.trim(),
            address: theatreAddressInput.trim(),
        };

        setIsSubmittingTheatre(true);
        try {
            if (editingTheatreId !== null) {
                const updated = await updateAdminTheatre(editingTheatreId, payload);
                await refreshAdminData(updated.city, selectedRoomId);
                setEditingTheatreId(null);
                setStatusBanner(`Updated theatre "${updated.name}" (${updated.city}).`);
            } else {
                const created = await createAdminTheatre(payload);
                await refreshAdminData(created.city, selectedRoomId);
                setStatusBanner(`Added theatre "${created.name}" (${created.city}).`);
            }
            setTheatreNameInput("");
            setTheatreCityInput("");
            setTheatreAddressInput("");
        } catch (err) {
            setStatusBanner(err.message || "Could not save theatre.");
        } finally {
            setIsSubmittingTheatre(false);
        }
    };

    const handleEditTheatre = (theatre) => {
        setEditingTheatreId(theatre.id);
        setTheatreNameInput(theatre.name);
        setTheatreCityInput(theatre.city);
        setTheatreAddressInput(theatre.address);
    };

    const handleCancelTheatreEdit = () => {
        setEditingTheatreId(null);
        setTheatreNameInput("");
        setTheatreCityInput("");
        setTheatreAddressInput("");
    };

    const handleDeleteTheatre = async (theatre) => {
        try {
            await deleteAdminTheatre(theatre.id);
            await refreshAdminData();
            if (editingTheatreId === theatre.id) {
                handleCancelTheatreEdit();
            }
            setStatusBanner(`Deleted theatre "${theatre.name}".`);
        } catch (err) {
            setStatusBanner(err.message || "Could not delete theatre.");
        }
    };

    const getRoomDraft = (theatreId) => {
        return roomDrafts[theatreId] || { name: "", capacity: "100" };
    };

    const updateRoomDraft = (theatreId, patch) => {
        setRoomDrafts((prev) => ({
            ...prev,
            [theatreId]: {
                ...getRoomDraft(theatreId),
                ...patch,
            },
        }));
    };

    const handleRoomSubmit = async (e, theatre) => {
        e.preventDefault();
        if (submittingRoomTheatreId === theatre.id) return;

        const draft = getRoomDraft(theatre.id);
        const payload = {
            name: draft.name.trim(),
            capacity: Number(draft.capacity),
        };

        setSubmittingRoomTheatreId(theatre.id);
        try {
            if (editingRoomId !== null) {
                const updated = await updateAdminRoom(editingRoomId, payload);
                await refreshAdminData(theatre.city, updated.id);
                setEditingRoomId(null);
                setStatusBanner(
                    `Updated room "${updated.name}" (${updated.capacity} seats) in ${theatre.name}.`,
                );
            } else {
                const created = await createAdminRoom(theatre.id, payload);
                await refreshAdminData(theatre.city, created.id);
                setStatusBanner(
                    `Added room "${created.name}" (${created.capacity} seats) to ${theatre.name}.`,
                );
            }
            setRoomDrafts((prev) => ({
                ...prev,
                [theatre.id]: { name: "", capacity: "100" },
            }));
        } catch (err) {
            setStatusBanner(err.message || "Could not save room.");
        } finally {
            setSubmittingRoomTheatreId(null);
        }
    };

    const handleEditRoom = (theatreId, room) => {
        setEditingRoomId(room.id);
        setRoomDrafts((prev) => ({
            ...prev,
            [theatreId]: {
                name: room.name,
                capacity: String(room.capacity),
            },
        }));
    };

    const handleCancelRoomEdit = (theatreId) => {
        setEditingRoomId(null);
        setRoomDrafts((prev) => ({
            ...prev,
            [theatreId]: { name: "", capacity: "100" },
        }));
    };

    const handleDeleteRoom = async (theatre, room) => {
        try {
            await deleteAdminRoom(room.id);
            await refreshAdminData();
            if (editingRoomId === room.id) {
                setEditingRoomId(null);
            }
            setStatusBanner(`Deleted room "${room.name}" from ${theatre.name}.`);
        } catch (err) {
            setStatusBanner(err.message || "Could not delete room.");
        }
    };

    const canScheduleScreening =
        !isSubmittingScreening &&
        Boolean(selectedMovie) &&
        Boolean(selectedLocation) &&
        availableRoomsForSelectedLocation.some((room) => room.id === selectedRoomId);

    return (
        <div className="admin-page">
            {/* Sticky Section Sub-Bar */}
            <div className="admin-subbar">
                <div className="admin-subbar-inner">
                    <nav className="admin-section-tabs" aria-label="Admin dashboard sections">
                        <button
                            type="button"
                            className={`admin-nav-tab ${activeSection === "sales" ? "active" : ""}`}
                            onClick={() => scrollToSection("sales")}
                        >
                            1. Sales Overview
                        </button>
                        <button
                            type="button"
                            className={`admin-nav-tab ${activeSection === "movies" ? "active" : ""}`}
                            onClick={() => scrollToSection("movies")}
                        >
                            2. Movies &amp; Screenings
                        </button>
                    </nav>

                    <span className="admin-role-badge desktop-only">Owner / Admin</span>
                </div>
            </div>

            <div className="admin-shell">
                {/* Dashboard Hero Heading */}
                <div className="admin-hero">
                    <span className="admin-eyebrow">Admin &amp; owner · v1.0</span>
                    <h1 className="admin-main-title">Rio Cinema dashboard</h1>
                    <p className="admin-main-subtitle">
                        Your daily sales and screening schedule, in one place.
                    </p>
                    <p className="admin-meta-caption">
                        Live database · Today, {formatDateLabel(todayIso)}
                    </p>
                </div>

                {statusBanner && (
                    <div className="admin-notice-banner info" role="status">
                        <span>{statusBanner}</span>
                        <button
                            type="button"
                            className="admin-banner-close"
                            onClick={() => setStatusBanner("")}
                            aria-label="Dismiss notification"
                        >
                            ×
                        </button>
                    </div>
                )}

                {isLoading ? (
                    <p role="status" className="admin-loading">
                        Loading dashboard data...
                    </p>
                ) : (
                    <>
                        {/* SECTION 1: SALES OVERVIEW */}
                        <section
                            ref={salesRef}
                            id="sales-overview"
                            className="admin-section"
                            aria-labelledby="heading-sales-overview"
                        >
                            <h2 id="heading-sales-overview" className="admin-section-title">
                                1. Sales Overview
                            </h2>

                            <div className="admin-filters-row">
                                <div className="admin-field-group">
                                    <label htmlFor="sales-location-filter" className="admin-label">
                                        Location
                                    </label>
                                    <div className="admin-select-wrapper">
                                        <select
                                            id="sales-location-filter"
                                            className="admin-select"
                                            value={locationFilter}
                                            onChange={(e) => setLocationFilter(e.target.value)}
                                        >
                                            <option value="All Locations">All Locations</option>
                                            {locationOptions.map((city) => (
                                                <option key={city} value={city}>
                                                    {city}
                                                </option>
                                            ))}
                                        </select>
                                        <ChevronDown size={16} className="admin-select-icon" />
                                    </div>
                                </div>

                                <div className="admin-field-group">
                                    <label htmlFor="sales-date-filter" className="admin-label">
                                        Date
                                    </label>
                                    <div className="admin-select-wrapper">
                                        <select
                                            id="sales-date-filter"
                                            className="admin-select"
                                            value={dateFilter}
                                            onChange={(e) => setDateFilter(e.target.value)}
                                        >
                                            <option value="today">Today</option>
                                            <option value="tomorrow">
                                                Tomorrow ({formatDateLabel(tomorrowIso)})
                                            </option>
                                            <option value="all">All Dates</option>
                                        </select>
                                        <ChevronDown size={16} className="admin-select-icon" />
                                    </div>
                                </div>
                            </div>

                            <div className="admin-kpi-grid">
                                <article className="admin-kpi-card">
                                    <span className="admin-kpi-label">Daily Ticket Revenue</span>
                                    <p className="admin-kpi-value gold">
                                        {formatCurrency(salesMetrics.totalRevenue)}
                                    </p>
                                    <hr className="admin-card-divider" />
                                    <div className="admin-kpi-breakdown">
                                        {salesMetrics.byCity.map((entry) => (
                                            <span key={entry.city}>
                                                {entry.city}{" "}
                                                <strong>{formatCurrency(entry.revenue)}</strong>
                                            </span>
                                        ))}
                                    </div>
                                </article>

                                <article className="admin-kpi-card">
                                    <span className="admin-kpi-label">Total Seats Sold</span>
                                    <p className="admin-kpi-value">
                                        {salesMetrics.totalSeats} seats
                                    </p>
                                    <hr className="admin-card-divider" />
                                    <div className="admin-kpi-breakdown">
                                        {salesMetrics.byCity.map((entry) => (
                                            <span key={entry.city}>
                                                {entry.city} <strong>{entry.seats} seats</strong>
                                            </span>
                                        ))}
                                    </div>
                                </article>
                            </div>

                            <div className="admin-subsection-header">
                                <h3 className="admin-subsection-title">
                                    Today&apos;s Screenings Performance
                                </h3>
                                <span className="admin-subsection-meta">
                                    {filteredSales.length}{" "}
                                    {filteredSales.length === 1 ? "screening" : "screenings"} ·{" "}
                                    {locationFilter}
                                </span>
                            </div>

                            {/* Desktop Table */}
                            <div className="admin-table-card desktop-only">
                                <table className="admin-table">
                                    <thead>
                                        <tr>
                                            <th>Movie Title</th>
                                            <th>Location</th>
                                            <th>Room</th>
                                            <th>Showtime</th>
                                            <th>Seats Sold</th>
                                            <th className="text-right">Screening Revenue</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {filteredSales.length === 0 ? (
                                            <tr>
                                                <td colSpan={6} className="admin-empty-cell">
                                                    No screenings match the selected filter.
                                                </td>
                                            </tr>
                                        ) : (
                                            filteredSales.map((row) => (
                                                <tr key={row.id}>
                                                    <td className="font-semibold">
                                                        {row.movieTitle}
                                                    </td>
                                                    <td>{row.city}</td>
                                                    <td>
                                                        {row.roomName} ({row.capacity} seats +{" "}
                                                        {row.wheelchairCapacity} wheelchair spaces)
                                                    </td>
                                                    <td>{row.showtime}</td>
                                                    <td>
                                                        {row.seatsSold} / {row.totalCapacity}
                                                    </td>
                                                    <td className="text-right text-gold font-semibold">
                                                        {formatCurrency(row.revenue)}
                                                    </td>
                                                </tr>
                                            ))
                                        )}
                                    </tbody>
                                    <tfoot>
                                        <tr>
                                            <td colSpan={4} className="admin-muted-text">
                                                Total across all locations
                                            </td>
                                            <td className="font-bold">
                                                {salesMetrics.totalSeats} seats
                                            </td>
                                            <td className="text-right text-gold font-bold">
                                                {formatCurrency(salesMetrics.totalRevenue)}
                                            </td>
                                        </tr>
                                    </tfoot>
                                </table>
                            </div>

                            {/* Mobile Cards */}
                            <div className="admin-mobile-cards mobile-only">
                                {filteredSales.map((row) => (
                                    <article key={row.id} className="admin-mobile-stat-card">
                                        <div className="admin-mobile-card-top">
                                            <h4 className="admin-mobile-card-title">
                                                {row.movieTitle}
                                            </h4>
                                            <span className="text-gold font-semibold">
                                                {row.city}
                                            </span>
                                        </div>
                                        <p className="admin-mobile-card-sub">
                                            {row.roomName} ({row.capacity} seats +{" "}
                                            {row.wheelchairCapacity} wheelchair spaces)
                                        </p>
                                        <hr className="admin-card-divider" />
                                        <div className="admin-mobile-card-metrics">
                                            <div>
                                                <span className="admin-mini-label">Showtime</span>
                                                <p className="admin-mini-value">{row.showtime}</p>
                                            </div>
                                            <div>
                                                <span className="admin-mini-label">Seats Sold</span>
                                                <p className="admin-mini-value">
                                                    {row.seatsSold} / {row.totalCapacity}
                                                </p>
                                            </div>
                                        </div>
                                        <div className="admin-mobile-card-footer">
                                            <span className="admin-mini-label">
                                                Screening Revenue
                                            </span>
                                            <span className="text-gold font-bold">
                                                {formatCurrency(row.revenue)}
                                            </span>
                                        </div>
                                    </article>
                                ))}
                            </div>

                            <p className="admin-footnote">
                                Seat #1 is permanently reserved for the owner in every screening and
                                is not included in seats sold.
                            </p>
                        </section>

                        <hr className="admin-section-divider" />

                        {/* SECTION 2: MOVIES & SCREENINGS */}
                        <section
                            ref={moviesRef}
                            id="movies-screenings"
                            className="admin-section"
                            aria-labelledby="heading-movies-screenings"
                        >
                            <div className="admin-section-intro">
                                <h2 id="heading-movies-screenings" className="admin-section-title">
                                    2. Movies &amp; Screenings
                                </h2>
                                <p className="admin-section-subtitle">
                                    Manage theatres and rooms, import movies, and schedule
                                    showtimes.
                                </p>
                            </div>

                            <div className="admin-workspace-grid">
                                {/* Left Panel: Import Movie from OMDb */}
                                <article className="admin-panel-card">
                                    <div className="admin-panel-header">
                                        <h3 className="admin-panel-title">
                                            Import Movie from OMDb
                                        </h3>
                                        <p className="admin-panel-desc">
                                            Preview a movie before adding it to Rio.
                                        </p>
                                    </div>

                                    <div className="admin-search-box">
                                        <Search size={16} className="admin-search-icon" />
                                        <input
                                            type="text"
                                            aria-label="Search OMDb by title or IMDb ID"
                                            placeholder="Search OMDb by title or IMDb ID..."
                                            value={omdbQuery}
                                            onChange={(e) => setOmdbQuery(e.target.value)}
                                        />
                                    </div>

                                    {previewMovie ? (
                                        <>
                                            <div>
                                                <span
                                                    className={`admin-status-pill ${
                                                        isPreviewAlreadyImported
                                                            ? "imported"
                                                            : "pending"
                                                    }`}
                                                >
                                                    Movie preview · {previewStatus}
                                                </span>
                                            </div>

                                            <div className="admin-omdb-preview-card">
                                                <img
                                                    src={previewMovie.posterUrl}
                                                    alt={`${previewMovie.title} poster`}
                                                    className="admin-omdb-poster"
                                                />
                                                <div className="admin-omdb-details">
                                                    <h4 className="admin-omdb-title">
                                                        {previewMovie.title}
                                                    </h4>
                                                    <p className="admin-omdb-meta">
                                                        {previewMovie.releaseYear || "—"}
                                                        {previewMovie.durationMinutes
                                                            ? ` · ${previewMovie.durationMinutes} min`
                                                            : ""}
                                                    </p>
                                                    {previewMovie.directors &&
                                                        previewMovie.directors.length > 0 && (
                                                            <>
                                                                <span className="admin-omdb-role">
                                                                    Director
                                                                </span>
                                                                <p className="admin-omdb-director">
                                                                    {previewMovie.directors.join(
                                                                        ", ",
                                                                    )}
                                                                </p>
                                                            </>
                                                        )}
                                                </div>
                                            </div>
                                        </>
                                    ) : (
                                        <div className="admin-omdb-empty">
                                            {isSearchingOmdb
                                                ? `Searching OMDb for "${cleanedOmdbQuery}"...`
                                                : `No OMDb match for "${omdbQuery}". Try Shang-Chi, Dune, Oppenheimer, or tt9376612.`}
                                        </div>
                                    )}

                                    <p className="admin-panel-hint">
                                        Import saves a local copy in your Rio movie library.
                                    </p>

                                    <button
                                        type="button"
                                        className="admin-btn-primary"
                                        onClick={handleImportMovie}
                                        disabled={!previewMovie || isCheckingPreview || isImportingMovie}
                                    >
                                        Import to Rio Database
                                    </button>
                                </article>

                                {/* Right Panel: Schedule a screening */}
                                <article ref={scheduleFormRef} className="admin-panel-card">
                                    <div className="admin-panel-header">
                                        <h3 className="admin-panel-title">
                                            {editingScreeningId !== null
                                                ? "Edit scheduled screening"
                                                : "Schedule a screening"}
                                        </h3>
                                        <p className="admin-panel-desc">
                                            Use a movie already saved in your Rio library.
                                        </p>
                                    </div>

                                    <form
                                        className="admin-schedule-form"
                                        onSubmit={handleScheduleSubmit}
                                    >
                                        <div className="admin-field-group">
                                            <label
                                                htmlFor="schedule-movie-select"
                                                className="admin-label"
                                            >
                                                Movie · from Rio library
                                            </label>
                                            <div className="admin-search-box">
                                                <Search size={16} className="admin-search-icon" />
                                                <input
                                                    type="search"
                                                    aria-label="Search Rio movie library"
                                                    placeholder="Search movies by title..."
                                                    maxLength={100}
                                                    value={movieQuery}
                                                    onChange={(e) => handleMovieQueryChange(e.target.value)}
                                                    onKeyDown={(e) => {
                                                        if (e.key === "Enter") e.preventDefault();
                                                    }}
                                                />
                                            </div>
                                            <div className="admin-select-wrapper">
                                                <select
                                                    id="schedule-movie-select"
                                                    className="admin-select"
                                                    value={selectedMovieId}
                                                    disabled={isLoadingLibrary}
                                                    onChange={(e) =>
                                                        setSelectedMovie(
                                                            movieOptions.find(
                                                                (movie) => movie.id === Number(e.target.value),
                                                            ) ?? null,
                                                        )
                                                    }
                                                >
                                                    {!selectedMovie && (
                                                        <option value="" disabled>
                                                            Select a movie
                                                        </option>
                                                    )}
                                                    {movieOptions.map((movie) => (
                                                        <option key={movie.id} value={movie.id}>
                                                            {movie.releaseYear
                                                                ? `${movie.title} (${movie.releaseYear})`
                                                                : movie.title}
                                                        </option>
                                                    ))}
                                                </select>
                                                <ChevronDown
                                                    size={16}
                                                    className="admin-select-icon"
                                                />
                                            </div>
                                            <p className="admin-panel-hint">
                                                {isLoadingLibrary
                                                    ? "Loading movies..."
                                                    : libraryError || (movieTotal === 0
                                                        ? "No matching movies."
                                                        : `${movieTotal} ${movieTotal === 1 ? "movie" : "movies"} found · Page ${moviePage} of ${movieTotalPages}`)}
                                            </p>
                                            {movieTotalPages > 1 && (
                                                <div className="admin-two-col-controls">
                                                    <button
                                                        type="button"
                                                        className="admin-btn-secondary"
                                                        disabled={isLoadingLibrary || moviePage <= 1}
                                                        onClick={() => handleMoviePageChange(moviePage - 1)}
                                                    >
                                                        Previous movies
                                                    </button>
                                                    <button
                                                        type="button"
                                                        className="admin-btn-secondary"
                                                        disabled={isLoadingLibrary || moviePage >= movieTotalPages}
                                                        onClick={() => handleMoviePageChange(moviePage + 1)}
                                                    >
                                                        Next movies
                                                    </button>
                                                </div>
                                            )}
                                        </div>

                                        <div className="admin-two-col-controls">
                                            <div className="admin-field-group">
                                                <span className="admin-label">Location</span>
                                                {locationOptions.length === 0 ? (
                                                    <p className="admin-panel-hint">
                                                        No locations yet. Add a theatre below.
                                                    </p>
                                                ) : (
                                                    <div
                                                        className="admin-choice-pair"
                                                        role="group"
                                                        aria-label="Location"
                                                    >
                                                        {locationOptions.map((city) => (
                                                            <button
                                                                key={city}
                                                                type="button"
                                                                className={`admin-choice-btn ${
                                                                    selectedLocation === city
                                                                        ? "active"
                                                                        : ""
                                                                }`}
                                                                onClick={() =>
                                                                    handleSelectLocation(city)
                                                                }
                                                            >
                                                                <span className="choice-main">
                                                                    {city}
                                                                </span>
                                                            </button>
                                                        ))}
                                                    </div>
                                                )}
                                            </div>

                                            <div className="admin-field-group">
                                                <span className="admin-label">Screening Room</span>
                                                {availableRoomsForSelectedLocation.length === 0 ? (
                                                    <p className="admin-panel-hint">
                                                        No rooms yet. Add a room to this theatre
                                                        below.
                                                    </p>
                                                ) : (
                                                    <div
                                                        className="admin-choice-pair"
                                                        role="group"
                                                        aria-label="Screening Room"
                                                    >
                                                        {availableRoomsForSelectedLocation.map(
                                                            (room) => (
                                                                <button
                                                                    key={room.id}
                                                                    type="button"
                                                                    className={`admin-choice-btn ${
                                                                        selectedRoomId === room.id
                                                                            ? "active"
                                                                            : ""
                                                                    }`}
                                                                    onClick={() =>
                                                                        setSelectedRoomId(room.id)
                                                                    }
                                                                >
                                                                    <span className="choice-main">
                                                                        {room.name}
                                                                    </span>

                                                                    <span className="choice-sub">
                                                                        {room.theatreName} ·{" "}
                                                                        {room.capacity} seats
                                                                    </span>
                                                                </button>
                                                            ),
                                                        )}
                                                    </div>
                                                )}
                                            </div>
                                        </div>

                                        <div className="admin-two-col-controls">
                                            <div className="admin-field-group">
                                                <label
                                                    htmlFor="schedule-date-input"
                                                    className="admin-label"
                                                >
                                                    Date
                                                </label>
                                                <input
                                                    id="schedule-date-input"
                                                    type="date"
                                                    className="admin-input"
                                                    value={screeningDate}
                                                    onChange={(e) =>
                                                        setScreeningDate(e.target.value)
                                                    }
                                                    required
                                                />
                                            </div>

                                            <div className="admin-field-group">
                                                <label
                                                    htmlFor="schedule-time-input"
                                                    className="admin-label"
                                                >
                                                    Start Time
                                                </label>
                                                <input
                                                    id="schedule-time-input"
                                                    type="time"
                                                    className="admin-input"
                                                    value={screeningStartTime}
                                                    onChange={(e) =>
                                                        setScreeningStartTime(e.target.value)
                                                    }
                                                    required
                                                />
                                            </div>
                                        </div>

                                        <div className="admin-showtime-rules">
                                            <p className="admin-rules-caption">
                                                Doors open 15 min before ads; ads start 12 min
                                                before movie
                                            </p>
                                            <p className="admin-rules-timeline">
                                                Doors {showtimeBreakdown.doors} · Ads{" "}
                                                {showtimeBreakdown.ads} · Movie{" "}
                                                {showtimeBreakdown.movie}
                                            </p>
                                        </div>

                                        <div className="admin-premiere-box">
                                            <div>
                                                <p className="admin-premiere-title">
                                                    {isAutoPremiere
                                                        ? "Premiere Screening (Automatic)"
                                                        : "Standard Screening Pricing"}
                                                </p>
                                                <p className="admin-premiere-sub">
                                                    {isAutoPremiere
                                                        ? "+15% premiere surcharge (€14.95) · Earliest scheduled screening"
                                                        : "Standard ticket price (€13.00) · An earlier screening is scheduled"}
                                                </p>
                                            </div>

                                            <span
                                                className={`admin-status-pill ${
                                                    isAutoPremiere ? "pending" : "imported"
                                                }`}
                                            >
                                                {isAutoPremiere ? "+15% Premiere" : "Standard"}
                                            </span>
                                        </div>

                                        <div className="admin-form-actions">
                                            <button
                                                type="submit"
                                                className="admin-btn-primary"
                                                disabled={!canScheduleScreening}
                                            >
                                                {isSubmittingScreening
                                                    ? editingScreeningId !== null
                                                        ? "Saving..."
                                                        : "Scheduling..."
                                                    : editingScreeningId !== null
                                                      ? "Save Screening Changes"
                                                      : "Schedule Screening"}
                                            </button>

                                            {editingScreeningId !== null && (
                                                <button
                                                    type="button"
                                                    className="admin-btn-secondary"
                                                    onClick={handleCancelEdit}
                                                >
                                                    Cancel Edit
                                                </button>
                                            )}
                                        </div>
                                    </form>
                                </article>
                            </div>

                            {/* Theatres & Rooms Management */}
                            <div className="admin-subsection-header">
                                <h3 className="admin-subsection-title">Theatres &amp; Rooms</h3>
                                <span className="admin-subsection-meta">
                                    {theatres.length}{" "}
                                    {theatres.length === 1 ? "theatre" : "theatres"} configured
                                </span>
                            </div>

                            <div className="admin-workspace-grid">
                                <article className="admin-panel-card">
                                    <div className="admin-panel-header">
                                        <h4 className="admin-panel-title">
                                            {editingTheatreId !== null
                                                ? "Edit theatre"
                                                : "Add a theatre"}
                                        </h4>
                                        <p className="admin-panel-desc">
                                            Create cinema locations directly in the database.
                                        </p>
                                    </div>

                                    <form
                                        className="admin-schedule-form"
                                        onSubmit={handleTheatreSubmit}
                                    >
                                        <div className="admin-field-group">
                                            <label
                                                htmlFor="theatre-name-input"
                                                className="admin-label"
                                            >
                                                Theatre Name
                                            </label>
                                            <input
                                                id="theatre-name-input"
                                                type="text"
                                                className="admin-input"
                                                placeholder="e.g. Rio Cinema Oulu"
                                                value={theatreNameInput}
                                                onChange={(e) =>
                                                    setTheatreNameInput(e.target.value)
                                                }
                                                required
                                            />
                                        </div>

                                        <div className="admin-two-col-controls">
                                            <div className="admin-field-group">
                                                <label
                                                    htmlFor="theatre-city-input"
                                                    className="admin-label"
                                                >
                                                    City
                                                </label>
                                                <input
                                                    id="theatre-city-input"
                                                    type="text"
                                                    className="admin-input"
                                                    placeholder="e.g. Oulu"
                                                    value={theatreCityInput}
                                                    onChange={(e) =>
                                                        setTheatreCityInput(e.target.value)
                                                    }
                                                    required
                                                />
                                            </div>

                                            <div className="admin-field-group">
                                                <label
                                                    htmlFor="theatre-address-input"
                                                    className="admin-label"
                                                >
                                                    Street Address
                                                </label>
                                                <input
                                                    id="theatre-address-input"
                                                    type="text"
                                                    className="admin-input"
                                                    placeholder="e.g. Hallituskatu 11"
                                                    value={theatreAddressInput}
                                                    onChange={(e) =>
                                                        setTheatreAddressInput(e.target.value)
                                                    }
                                                    required
                                                />
                                            </div>
                                        </div>

                                        <div className="admin-form-actions">
                                            <button
                                                type="submit"
                                                className="admin-btn-primary"
                                                disabled={isSubmittingTheatre}
                                            >
                                                {isSubmittingTheatre
                                                    ? "Saving..."
                                                    : editingTheatreId !== null
                                                      ? "Save Theatre Changes"
                                                      : "Add Theatre"}
                                            </button>

                                            {editingTheatreId !== null && (
                                                <button
                                                    type="button"
                                                    className="admin-btn-secondary"
                                                    onClick={handleCancelTheatreEdit}
                                                >
                                                    Cancel Theatre Edit
                                                </button>
                                            )}
                                        </div>
                                    </form>
                                </article>

                                <div className="admin-theatres-list">
                                    {theatres.length === 0 ? (
                                        <div className="admin-omdb-empty">
                                            No theatres in the database yet. Add your first theatre
                                            on the left, then add screening rooms to it.
                                        </div>
                                    ) : (
                                        theatres.map((theatre) => {
                                            const draft = getRoomDraft(theatre.id);
                                            const isEditingRoomInThisTheatre = (
                                                theatre.rooms || []
                                            ).some((r) => r.id === editingRoomId);

                                            return (
                                                <article
                                                    key={theatre.id}
                                                    className="admin-panel-card"
                                                >
                                                    <div className="admin-theatre-card-head">
                                                        <div>
                                                            <h4 className="admin-panel-title">
                                                                {theatre.name}
                                                            </h4>
                                                            <p className="admin-panel-desc">
                                                                {theatre.city} · {theatre.address}
                                                            </p>
                                                        </div>
                                                        <div className="admin-row-actions">
                                                            <button
                                                                type="button"
                                                                className="admin-action-link edit"
                                                                onClick={() =>
                                                                    handleEditTheatre(theatre)
                                                                }
                                                            >
                                                                Edit Theatre
                                                            </button>
                                                            <button
                                                                type="button"
                                                                className="admin-action-link delete"
                                                                onClick={() =>
                                                                    handleDeleteTheatre(theatre)
                                                                }
                                                            >
                                                                Delete Theatre
                                                            </button>
                                                        </div>
                                                    </div>

                                                    {(theatre.rooms || []).length > 0 && (
                                                        <ul className="admin-room-list">
                                                            {theatre.rooms.map((room) => (
                                                                <li
                                                                    key={room.id}
                                                                    className="admin-room-item"
                                                                >
                                                                    <span>
                                                                        <strong>{room.name}</strong>{" "}
                                                                        · {room.capacity} seats
                                                                    </span>
                                                                    <div className="admin-row-actions">
                                                                        <button
                                                                            type="button"
                                                                            className="admin-action-link edit"
                                                                            onClick={() =>
                                                                                handleEditRoom(
                                                                                    theatre.id,
                                                                                    room,
                                                                                )
                                                                            }
                                                                        >
                                                                            Edit Room
                                                                        </button>
                                                                        <button
                                                                            type="button"
                                                                            className="admin-action-link delete"
                                                                            onClick={() =>
                                                                                handleDeleteRoom(
                                                                                    theatre,
                                                                                    room,
                                                                                )
                                                                            }
                                                                        >
                                                                            Delete Room
                                                                        </button>
                                                                    </div>
                                                                </li>
                                                            ))}
                                                        </ul>
                                                    )}

                                                    <form
                                                        className="admin-room-inline-form"
                                                        onSubmit={(e) =>
                                                            handleRoomSubmit(e, theatre)
                                                        }
                                                    >
                                                        <input
                                                            type="text"
                                                            aria-label={`Room name for ${theatre.name}`}
                                                            className="admin-input"
                                                            placeholder="Room name (e.g. Room 1)"
                                                            value={draft.name}
                                                            onChange={(e) =>
                                                                updateRoomDraft(theatre.id, {
                                                                    name: e.target.value,
                                                                })
                                                            }
                                                            required
                                                        />
                                                        <input
                                                            type="number"
                                                            min={1}
                                                            max={5000}
                                                            aria-label={`Seat capacity for ${theatre.name}`}
                                                            className="admin-input"
                                                            placeholder="Seats"
                                                            value={draft.capacity}
                                                            onChange={(e) =>
                                                                updateRoomDraft(theatre.id, {
                                                                    capacity: e.target.value,
                                                                })
                                                            }
                                                            required
                                                        />
                                                        <button
                                                            type="submit"
                                                            className="admin-btn-secondary"
                                                            disabled={
                                                                submittingRoomTheatreId ===
                                                                theatre.id
                                                            }
                                                        >
                                                            {isEditingRoomInThisTheatre
                                                                ? "Save Room"
                                                                : "Add Room"}
                                                        </button>
                                                        {isEditingRoomInThisTheatre && (
                                                            <button
                                                                type="button"
                                                                className="admin-btn-secondary"
                                                                onClick={() =>
                                                                    handleCancelRoomEdit(theatre.id)
                                                                }
                                                            >
                                                                Cancel
                                                            </button>
                                                        )}
                                                    </form>
                                                </article>
                                            );
                                        })
                                    )}
                                </div>
                            </div>

                            {/* Scheduled Screenings List */}
                            <div className="admin-subsection-header">
                                <h3 className="admin-subsection-title">Scheduled Screenings</h3>
                                <span className="admin-subsection-meta">
                                    {upcomingScreenings.length} upcoming{" "}
                                    {upcomingScreenings.length === 1 ? "screening" : "screenings"}
                                </span>
                            </div>

                            {/* Desktop Table */}
                            <div className="admin-table-card desktop-only">
                                <table className="admin-table">
                                    <thead>
                                        <tr>
                                            <th>Movie</th>
                                            <th>Location</th>
                                            <th>Room</th>
                                            <th>Date &amp; Start Time</th>
                                            <th>Premiere</th>
                                            <th className="text-right">Actions</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {upcomingScreenings.map((item) => (
                                            <tr key={item.id}>
                                                <td className="font-semibold">{item.movieTitle}</td>
                                                <td>
                                                    {item.city}
                                                    <span className="admin-muted-text">
                                                        {" · "}
                                                        {item.theatreName}
                                                    </span>
                                                </td>
                                                <td>
                                                    {item.roomName} ({item.capacity} seats)
                                                </td>
                                                <td className="admin-datetime-cell">
                                                    <span>{formatDateLabel(item.date)} · </span>
                                                    <span>{item.startTime}</span>
                                                </td>
                                                <td>
                                                    {item.isFirstScreening ? (
                                                        <span className="text-gold font-semibold">
                                                            +15% premiere
                                                        </span>
                                                    ) : (
                                                        <span className="admin-muted-text">
                                                            Standard
                                                        </span>
                                                    )}
                                                </td>
                                                <td className="text-right">
                                                    <div className="admin-row-actions">
                                                        <button
                                                            type="button"
                                                            className="admin-action-link edit"
                                                            onClick={() =>
                                                                handleEditScreening(item)
                                                            }
                                                        >
                                                            Edit
                                                        </button>
                                                        <button
                                                            type="button"
                                                            className="admin-action-link delete"
                                                            onClick={() =>
                                                                handleDeleteScreening(
                                                                    item.id,
                                                                    item.movieTitle,
                                                                )
                                                            }
                                                        >
                                                            Delete
                                                        </button>
                                                    </div>
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>

                            {/* Mobile Cards */}
                            <div className="admin-mobile-cards mobile-only">
                                {upcomingScreenings.map((item) => (
                                    <article key={item.id} className="admin-mobile-stat-card">
                                        <h4 className="admin-mobile-card-title">
                                            {item.movieTitle}
                                        </h4>
                                        <p className="admin-mobile-card-sub">
                                            {item.city} · {item.theatreName}
                                            <br />
                                            {item.roomName} ({item.capacity} seats)
                                        </p>
                                        <p className="admin-mobile-card-time">
                                            {formatDateLabel(item.date)} · {item.startTime}
                                        </p>

                                        {item.isFirstScreening && (
                                            <div>
                                                <span className="admin-status-pill pending">
                                                    First Screening Ever · +15%
                                                </span>
                                            </div>
                                        )}

                                        <div className="admin-mobile-action-grid">
                                            <button
                                                type="button"
                                                className="admin-mobile-btn edit"
                                                onClick={() => handleEditScreening(item)}
                                            >
                                                Edit
                                            </button>
                                            <button
                                                type="button"
                                                className="admin-mobile-btn delete"
                                                onClick={() =>
                                                    handleDeleteScreening(item.id, item.movieTitle)
                                                }
                                            >
                                                Delete
                                            </button>
                                        </div>
                                    </article>
                                ))}
                            </div>
                        </section>
                    </>
                )}
            </div>
        </div>
    );
}
