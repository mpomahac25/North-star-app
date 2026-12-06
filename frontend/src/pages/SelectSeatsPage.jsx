import { useEffect, useMemo, useRef, useState } from "react";

import {
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";

import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ChevronLeft,
  Film,
  Minus,
  Plus,
  Sparkles,
} from "lucide-react";

import {
    fetchMovieDetails,
    fetchMovieScreenings,
} from "../api";

import {
    getSeatKey,
    formatSeatLabel,
} from "../utils/seatMapLayout";

import { useSeatSelection } from "../utils/useSeatSelection";
import { addCartItem, loadCartItems } from "../utils/cartStorage";

import {
    estimateCartPrice,
    isValidTicketPrice,
} from "../utils/cartPricing";

import "./SelectSeatsPage.css";

function formatCurrencyCents(cents) {
  const euros = (Number(cents || 0) / 100).toFixed(2).replace(".", ",");
  return `${euros} €`;
}

function formatDateDisplay(isoString) {
  if (!isoString) return "TBA";
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return "TBA";
  return date.toLocaleDateString("en-GB", {
    timeZone: "Europe/Helsinki",
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function formatTimeDisplay(isoString) {
  if (!isoString) return "--:--";
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return "--:--";
  return date.toLocaleTimeString("en-GB", {
    timeZone: "Europe/Helsinki",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function getDateKey(isoString) {
  if (!isoString) return "";
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-CA", { timeZone: "Europe/Helsinki" });
}

export default function SelectSeatsPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();

  const [movie, setMovie] = useState(location.state?.movie || null);
  const [screenings, setScreenings] = useState(
    Array.isArray(location.state?.screenings) ? location.state.screenings : [],
  );
  const [isLoadingPage, setIsLoadingPage] = useState(!location.state?.movie);
  const [pageError, setPageError] = useState("");

  const initialScreeningId =
    searchParams.get("screeningId") ||
    location.state?.selectedScreeningId ||
    "";
  const pendingSeatSelectionRef = useRef(
    Array.isArray(location.state?.selectedSeats)
      ? {
          screeningId: String(initialScreeningId),
          seats: location.state.selectedSeats,
        }
      : null,
  );
  const [selectedScreeningId, setSelectedScreeningId] = useState(
    String(initialScreeningId),
  );

  const [submitError, setSubmitError] = useState("");

  // Load movie metadata and upcoming screenings
  useEffect(() => {
    let cancelled = false;

    async function loadMovieAndScreenings() {
      setIsLoadingPage(true);
      setPageError("");

      try {
        const [movieData, screeningsData] = await Promise.all([
          fetchMovieDetails(id),
          fetchMovieScreenings(id),
        ]);

        if (cancelled) return;

        setMovie(movieData);
        const list = Array.isArray(screeningsData) ? screeningsData : [];
        setScreenings(list);

        if (list.length > 0) {
          setSelectedScreeningId((prev) => {
            if (prev && list.some((s) => String(s.id) === String(prev))) {
              return String(prev);
            }
            return String(list[0].id);
          });
        }
      } catch (error) {
        if (!cancelled) {
          setPageError(error.message || "Could not load screening details.");
        }
      } finally {
        if (!cancelled) {
          setIsLoadingPage(false);
        }
      }
    }

    loadMovieAndScreenings();
    return () => {
      cancelled = true;
    };
  }, [id]);

  const activeScreening = useMemo(() => {
    if (screenings.length === 0) return null;
    return (
      screenings.find(
        (item) => String(item.id) === String(selectedScreeningId),
      ) || screenings[0]
    );
  }, [screenings, selectedScreeningId]);

  const {
    availability,
    selectedSeats,
    isLoadingSeats,
    seatsError,
    seatNotice,
    showSeatMap,
    canSelectSeats,
    toggleSeat,
    suggestSeats,
    retrySeats,
  } = useSeatSelection(
    activeScreening?.id,
    pendingSeatSelectionRef,
  );

  const roomCapacity = availability?.capacity ?? null;

  const evaluatedRows = (availability?.seatRows ?? []).map(
    (row) => ({
      rowNumber: row.rowNumber,
      seats: row.displaySeats,
    }),
  );

  const wheelchairSpaces = availability?.wheelchairSpaces ?? [];

  const hasGapWarning =
    availability?.hasIsolatedSeatWarning ?? false;

  const regularSelectedCount = selectedSeats.filter(
    (seat) => seat.row !== 0,
  ).length;

  const suggestionLimit = Math.min(10, roomCapacity ?? 0);

  // Filter dropdown options cleanly
  const cinemaOptions = useMemo(() => {
    const seen = new Set();
    return screenings
      .map((s) => s.theatreName || `${s.city} Cinema`)
      .filter((name) => {
        if (seen.has(name)) return false;
        seen.add(name);
        return true;
      });
  }, [screenings]);

  const activeCinema = activeScreening
    ? activeScreening.theatreName || `${activeScreening.city} Cinema`
    : "";

  const screeningsForCinema = useMemo(
    () =>
      screenings.filter(
        (s) => (s.theatreName || `${s.city} Cinema`) === activeCinema,
      ),
    [screenings, activeCinema],
  );

  const dateOptions = useMemo(() => {
    const map = new Map();
    for (const s of screeningsForCinema) {
      const key = getDateKey(s.startTime);
      if (key && !map.has(key)) {
        map.set(key, formatDateDisplay(s.startTime));
      }
    }
    return Array.from(map.entries()).map(([key, label]) => ({ key, label }));
  }, [screeningsForCinema]);

  const activeDateKey = activeScreening
    ? getDateKey(activeScreening.startTime)
    : "";

  const screeningsForDate = useMemo(
    () =>
      screeningsForCinema.filter(
        (s) => getDateKey(s.startTime) === activeDateKey,
      ),
    [screeningsForCinema, activeDateKey],
  );

  function handleCinemaChange(nextCinema) {
    const match = screenings.find(
      (s) => (s.theatreName || `${s.city} Cinema`) === nextCinema,
    );
    if (match) {
      setSelectedScreeningId(String(match.id));
    }
  }

  function handleDateChange(nextDateKey) {
    const match = screeningsForCinema.find(
      (s) => getDateKey(s.startTime) === nextDateKey,
    );
    if (match) {
      setSelectedScreeningId(String(match.id));
    }
  }

  function handleToggleSeat(seat) {
    setSubmitError("");
    return toggleSeat(seat);
  }

  function handleTicketStepper(delta) {
    setSubmitError("");
    return suggestSeats(delta);
  }

  const sortedSelectedSeats = useMemo(
    () => [...selectedSeats].sort((a, b) => a.number - b.number),
    [selectedSeats],
  );

  const unitPriceCents = activeScreening?.priceCents;
  const hasValidPrice = isValidTicketPrice(unitPriceCents);

  const totalCents = hasValidPrice
    ? sortedSelectedSeats.length * unitPriceCents
    : null;

  const totalFormatted = hasValidPrice
    ? formatCurrencyCents(totalCents)
    : "Price unavailable";

    function handleProceedToCart(event) {
        if (event) event.preventDefault();

        if (!canSelectSeats) {
            setSubmitError(
                "Seat availability could not be verified. Please reload the seat map."
            );
            return;
        }

        if (!activeScreening || sortedSelectedSeats.length === 0) {
            setSubmitError("Please select at least one available seat.");
            return;
        }

        if (!hasValidPrice) {
            setSubmitError("The screening price is unavailable.");
            return;
        }

        setSubmitError("");

        const storedCart = loadCartItems();

        const previousItem = storedCart.items.find(
            (item) =>
                item.screeningId === String(activeScreening.id),
        );

        const previousTypes = new Map(
            (previousItem?.seats ?? []).map((seat) => [
                getSeatKey(seat.row, seat.number),
                seat.ticketType,
            ]),
        );

        const seats = sortedSelectedSeats.map((seat) => ({
            row: seat.row,
            number: seat.number,
            ticketType:
                previousTypes.get(getSeatKey(seat.row, seat.number)) ?? "adult",
        }));

        const cartItem = {
            id: `screening-${activeScreening.id}`,
            screeningId: activeScreening.id,
            movieId: movie?.id ?? id,
            movieTitle: movie?.title || "Cinema Ticket",
            posterUrl: movie?.posterUrl || null,
            theatre: `${activeCinema} · ${activeScreening.roomName || "Room 1"}`,
            showtime: `${formatDateDisplay(activeScreening.startTime)} · ${formatTimeDisplay(activeScreening.startTime)}`,
            seats,
            unitPriceCents,
            priceCents: estimateCartPrice(seats, unitPriceCents),
        };

        const { items, persisted } = addCartItem(
            storedCart.items,
            cartItem,
        );

        navigate("/cart", {
            state: {
                cartItems: items,
                cartInvalidItemsCount: storedCart.invalidItemsCount,
                cartStorageUnavailable:
                    storedCart.storageUnavailable || !persisted,
            },
        });
    }

  const roomLabel =
    roomCapacity === null ? "Seat map"
      : roomCapacity <= 50 ? `Tiny room · ${roomCapacity} seats`
        : roomCapacity <= 100 ? `Small room · ${roomCapacity} seats`
          : roomCapacity <= 200 ? `Large room · ${roomCapacity} seats`
            : `Huge room · ${roomCapacity} seats`;

  // SVG dimensions calculated cleanly for 10x10 and 10x20 rooms
  const seatSize = 26;
  const seatGap = 6;
  const rowStep = 32;
  const gridWidth = 10 * seatSize + 9 * seatGap;
  const gridLeft = 44;
  const gridTop = 34;
  const gridHeight = evaluatedRows.length * rowStep;
  const wheelchairRowY = gridTop + gridHeight;
  const screenY = wheelchairRowY + rowStep + 10;
  const svgWidth = gridLeft + gridWidth + 24;
  const svgHeight = gridTop + gridHeight + rowStep + 48;

  return (
    <div className="seats-page">
      <div className="seats-shell">
        {/* Mobile Top Header */}
        <header className="seats-mobile-header mobile-only">
          <button
            type="button"
            className="seats-icon-back"
            onClick={() => navigate(`/details/${id}`)}
            aria-label="Back to movie details"
          >
            <ChevronLeft size={22} />
          </button>
          <h1 className="seats-mobile-title">Select seats</h1>
          <span className="seats-mobile-spacer" aria-hidden="true" />
        </header>

        {/* Desktop Top Header */}
        <div className="seats-desktop-header desktop-only">
          <div>
            <h1 className="seats-desktop-title">Select seats</h1>
            <p className="seats-desktop-subtitle">
              {movie
                ? `Choose your spot for ${movie.title} at ${activeCinema || "Rio Cinema"}.`
                : "Choose your spot for your upcoming screening."}
            </p>
          </div>

          <button
            type="button"
            className="seats-back-link"
            onClick={() => navigate(`/details/${id}`)}
          >
            <ArrowLeft size={16} />
            <span>Back to Details</span>
          </button>
        </div>

        {isLoadingPage && (
          <p role="status" className="seats-status-msg">
            Loading screening and seat map...
          </p>
        )}

        {!isLoadingPage && pageError && (
          <div role="alert" className="seats-error-box">
            <p>{pageError}</p>
            <button
              type="button"
              className="seats-secondary-btn"
              onClick={() => navigate(`/details/${id}`)}
            >
              Back to Details
            </button>
          </div>
        )}

        {!isLoadingPage && !pageError && screenings.length === 0 && (
          <div className="seats-error-box">
            <p>No upcoming screenings are available for this movie yet.</p>
            <button
              type="button"
              className="seats-secondary-btn"
              onClick={() => navigate("/explore")}
            >
              Browse Movies
            </button>
          </div>
        )}

        {!isLoadingPage && !pageError && screenings.length > 0 && (
          <>
            {/* Mobile Movie & Screening Selectors */}
            <div className="seats-mobile-controls mobile-only">
              <h2 className="seats-mobile-movie">{movie?.title || "Movie"}</h2>

              <div className="seats-field-group">
                <label
                  htmlFor="mobile-cinema-select"
                  className="seats-field-label"
                >
                  Cinema
                </label>
                <select
                  id="mobile-cinema-select"
                  className="seats-select"
                  value={activeCinema}
                  onChange={(e) => handleCinemaChange(e.target.value)}
                >
                  {cinemaOptions.map((cinema) => (
                    <option key={cinema} value={cinema}>
                      {cinema}
                    </option>
                  ))}
                </select>
              </div>

              <div className="seats-two-cols">
                <div className="seats-field-group">
                  <label
                    htmlFor="mobile-date-select"
                    className="seats-field-label"
                  >
                    Date
                  </label>
                  <select
                    id="mobile-date-select"
                    className="seats-select"
                    value={activeDateKey}
                    onChange={(e) => handleDateChange(e.target.value)}
                  >
                    {dateOptions.map((opt) => (
                      <option key={opt.key} value={opt.key}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="seats-field-group">
                  <label
                    htmlFor="mobile-time-select"
                    className="seats-field-label"
                  >
                    Time
                  </label>
                  <select
                    id="mobile-time-select"
                    className="seats-select"
                    value={String(activeScreening?.id || "")}
                    onChange={(e) => setSelectedScreeningId(e.target.value)}
                  >
                    {screeningsForDate.map((s) => (
                      <option key={s.id} value={String(s.id)}>
                        {formatTimeDisplay(s.startTime)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            <div className="seats-main-grid">
              {/* Left / Main Interactive SVG Seat Map Card */}
              <section
                className="seats-map-card"
                aria-labelledby="seat-map-room-heading"
              >
                <div className="seats-map-card-header">
                  <div>
                    <h2 id="seat-map-room-heading" className="seats-room-title">
                      {roomLabel}
                    </h2>
                    <p className="seats-room-meta">
                      {activeScreening?.roomName || "Room 1"} ·{" "}
                      {activeScreening?.city || "Oulu"}
                    </p>
                  </div>

                  <div className="seats-quick-suggest">
                    <span className="seats-selected-badge">
                      {sortedSelectedSeats.length}{" "}
                      {sortedSelectedSeats.length === 1
                        ? "seat selected"
                        : "seats selected"}
                    </span>
                    <div
                      className="seats-stepper"
                      role="group"
                      aria-label="Suggest seat count"
                      title="Suggest regular seats. Select wheelchair spaces separately."
                    >
                      <button
                        type="button"
                        className="seats-stepper-btn"
                        onClick={() => handleTicketStepper(-1)}
                        disabled={
                          !canSelectSeats ||
                          regularSelectedCount === 0 ||
                          regularSelectedCount > suggestionLimit
                        }
                        aria-label="Decrease ticket count"
                      >
                        <Minus size={14} />
                      </button>

                      <span className="seats-stepper-count">
                        <Sparkles size={12} />
                        {regularSelectedCount}
                      </span>

                      <button
                        type="button"
                        className="seats-stepper-btn"
                        onClick={() => handleTicketStepper(1)}
                        disabled={
                          !canSelectSeats ||
                          regularSelectedCount >= suggestionLimit
                        }
                        aria-label="Increase ticket count"
                      >
                        <Plus size={14} />
                      </button>
                    </div>
                  </div>
                </div>

                {isLoadingSeats && (
                  <p role="status" className="seats-status-msg">
                    {showSeatMap
                      ? "Checking seat availability..."
                      : "Loading seats..."}
                  </p>
                )}

                {seatsError && (
                  <div role="alert" className="seats-inline-error">
                    <p>{seatsError}</p>
                    <button
                      type="button"
                      className="seats-secondary-btn"
                      onClick={retrySeats}
                    >
                      Retry loading seats
                    </button>
                  </div>
                )}

              {/* Interactive SVG Seating Map: Back Doors at Top, Screen at Bottom near Row 1 */}
              {showSeatMap && (
                <div className="seats-svg-wrapper">
                  <svg
                    viewBox={`0 0 ${svgWidth} ${svgHeight}`}
                    className="seats-svg"
                    role="group"
                    aria-label={`${roomLabel} interactive seating map`}
                  >
                    {/* Top Rear Entrances & Back Label */}
                    <text
                      x={gridLeft}
                      y={18}
                      className="svg-entrance-label"
                      textAnchor="start"
                    >
                      Entrance ↓
                    </text>
                    <text
                      x={gridLeft + gridWidth / 2}
                      y={18}
                      className="svg-back-label"
                      textAnchor="middle"
                    >
                      BACK
                    </text>
                    <text
                      x={gridLeft + gridWidth}
                      y={18}
                      className="svg-entrance-label"
                      textAnchor="end"
                    >
                      ↓ Entrance
                    </text>

                    {/* Side Aisle Bars */}
                    <rect
                      x={gridLeft - 10}
                      y={gridTop}
                      width={4}
                      height={gridHeight + rowStep - 6}
                      rx={2}
                      className="svg-aisle-bar"
                    />
                    <rect
                      x={gridLeft + gridWidth + 6}
                      y={gridTop}
                      width={4}
                      height={gridHeight + rowStep - 6}
                      rx={2}
                      className="svg-aisle-bar"
                    />

                    {/* Row Header */}
                    <text
                      x={14}
                      y={gridTop - 10}
                      className="svg-row-header"
                      textAnchor="middle"
                    >
                      ROW
                    </text>

                    {/* Seat Rows (Top = Back Row, Bottom = Row 1 near Screen) */}
                    {evaluatedRows.map((row, rowIdx) => {
                      const y = gridTop + rowIdx * rowStep;

                      return (
                        <g key={row.rowNumber}>
                          <text
                            x={14}
                            y={y + seatSize / 2 + 4}
                            className="svg-row-number"
                            textAnchor="middle"
                          >
                            {row.rowNumber}
                          </text>

                          {row.seats.map((seat, colIdx) => {
                            const x = gridLeft + colIdx * (seatSize + seatGap);
                            const isDisabled =
                              !canSelectSeats ||
                              seat.status === "owner" ||
                              seat.status === "occupied";
                            const isSelected = seat.status === "selected";

                            return (
                              <g
                                key={`${seat.row}-${seat.number}`}
                                role="button"
                                tabIndex={isDisabled ? -1 : 0}
                                aria-label={`Row ${seat.row} Seat ${seat.number} (${seat.status})`}
                                aria-pressed={isSelected}
                                aria-disabled={isDisabled}
                                className={`svg-seat svg-seat--${seat.status}`}
                                onClick={() => handleToggleSeat(seat)}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter" || e.key === " ") {
                                    e.preventDefault();
                                    handleToggleSeat(seat);
                                  }
                                }}
                              >
                                <rect
                                  x={x}
                                  y={y}
                                  width={seatSize}
                                  height={seatSize}
                                  rx={5}
                                  className="svg-seat-rect"
                                />
                                <text
                                  x={x + seatSize / 2}
                                  y={y + seatSize / 2 + 4}
                                  textAnchor="middle"
                                  className="svg-seat-text"
                                >
                                  {seat.number}
                                </text>
                              </g>
                            );
                          })}
                        </g>
                      );
                    })}

                    {showSeatMap && wheelchairSpaces.length > 0 && (
                      <g aria-label="Wheelchair spaces at the front">
                        <text
                          x={14}
                          y={wheelchairRowY + seatSize / 2 + 4}
                          className="svg-row-number"
                          textAnchor="middle"
                        >
                          WC
                        </text>
                        {wheelchairSpaces.map((seat, colIdx) => {
                          const x = gridLeft + colIdx * (seatSize + seatGap);
                          const isDisabled =
                            !canSelectSeats || seat.status === "occupied";

                          return (
                            <g
                              key={getSeatKey(seat.row, seat.number)}
                              role="button"
                              tabIndex={isDisabled ? -1 : 0}
                              aria-label={`Wheelchair space ${formatSeatLabel(seat)} (${seat.status})`}
                              aria-pressed={seat.status === "selected"}
                              aria-disabled={isDisabled}
                              className={`svg-wheelchair-seat svg-wheelchair-seat--${seat.status}`}
                              onClick={() => handleToggleSeat(seat)}
                              onKeyDown={(event) => {
                                if (event.key === "Enter" || event.key === " ") {
                                  event.preventDefault();
                                  handleToggleSeat(seat);
                                }
                              }}
                            >
                              <rect
                                x={x}
                                y={wheelchairRowY}
                                width={seatSize}
                                height={seatSize}
                                rx={5}
                                className="svg-wheelchair-seat-rect"
                              />
                              <text
                                x={x + seatSize / 2}
                                y={wheelchairRowY + seatSize / 2 + 4}
                                textAnchor="middle"
                                className="svg-seat-text"
                              >
                                {formatSeatLabel(seat)}
                              </text>
                            </g>
                          );
                        })}
                      </g>
                    )}

                    {/* Front screen sits beyond Row 1 and the wheelchair row. */}
                    <rect
                      x={gridLeft + 14}
                      y={screenY}
                      width={gridWidth - 28}
                      height={4}
                      rx={2}
                      className="svg-screen-bar"
                    />
                    <text
                      x={gridLeft + gridWidth / 2}
                      y={screenY + 20}
                      textAnchor="middle"
                      className="svg-screen-label"
                    >
                      SCREEN · FRONT
                    </text>
                  </svg>
                </div>
                )}

                {/* Color Legend */}
                <div className="seats-legend" aria-label="Seat status legend">
                  <span className="seats-legend-item">
                    <i className="legend-dot available" />
                    Available
                  </span>
                  <span className="seats-legend-item">
                    <i className="legend-dot selected" />
                    Selected
                  </span>
                  <span className="seats-legend-item">
                    <i className="legend-dot occupied" />
                    Booked / unavailable
                  </span>
                  <span className="seats-legend-item">
                    <i className="legend-dot warning" />
                    May isolate a seat
                  </span>
                  <span className="seats-legend-item">
                    <i className="legend-dot owner" />1 · Owner reserved
                  </span>
                </div>

                <p className="seats-helper-note">
                  Wheelchair spaces W1–W10 are located at the front. Yellow
                  seats may leave a single seat isolated. Seat 1 is permanently
                  reserved for the cinema owner.
                </p>

                {hasGapWarning && (
                  <div
                    className="seats-warning-banner"
                    role="status"
                    aria-live="polite"
                  >
                    <AlertTriangle size={16} />
                    <span>
                      Heads up: your selection leaves a single empty seat isolated.
                      You can still continue.
                    </span>
                  </div>
                )}
              </section>

              {/* Right Column: Your Selection Summary Card */}
              <aside
                className="seats-summary-card"
                aria-label="Your selection summary"
              >
                <h2 className="seats-summary-heading desktop-only">
                  Your selection
                </h2>

                <div className="seats-movie-mini desktop-only">
                  {movie?.posterUrl ? (
                    <img
                      src={movie.posterUrl}
                      alt={`${movie.title} poster`}
                      className="seats-mini-poster"
                    />
                  ) : (
                    <div className="seats-mini-poster-fallback">
                      <Film size={20} />
                    </div>
                  )}
                  <div>
                    <h3 className="seats-mini-title">{movie?.title}</h3>
                    <p className="seats-mini-genres">
                      {(movie?.genres || []).join(" · ")}
                    </p>
                    <span className="seats-mini-tag">Your cinema visit</span>
                  </div>
                </div>

                {/* Desktop Cinema / Date / Time Pickers */}
                <div className="seats-desktop-selectors desktop-only">
                  <div className="seats-field-group">
                    <label
                      htmlFor="desktop-cinema-select"
                      className="seats-field-label"
                    >
                      Cinema
                    </label>
                    <select
                      id="desktop-cinema-select"
                      className="seats-select"
                      value={activeCinema}
                      onChange={(e) => handleCinemaChange(e.target.value)}
                    >
                      {cinemaOptions.map((cinema) => (
                        <option key={cinema} value={cinema}>
                          {cinema}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="seats-two-cols">
                    <div className="seats-field-group">
                      <label
                        htmlFor="desktop-date-select"
                        className="seats-field-label"
                      >
                        Date
                      </label>
                      <select
                        id="desktop-date-select"
                        className="seats-select"
                        value={activeDateKey}
                        onChange={(e) => handleDateChange(e.target.value)}
                      >
                        {dateOptions.map((opt) => (
                          <option key={opt.key} value={opt.key}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="seats-field-group">
                      <label
                        htmlFor="desktop-time-select"
                        className="seats-field-label"
                      >
                        Time
                      </label>
                      <select
                        id="desktop-time-select"
                        className="seats-select"
                        value={String(activeScreening?.id || "")}
                        onChange={(e) => setSelectedScreeningId(e.target.value)}
                      >
                        {screeningsForDate.map((s) => (
                          <option key={s.id} value={String(s.id)}>
                            {formatTimeDisplay(s.startTime)}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>

                {/* Selected Seat Chips */}
                <div className="seats-selected-section">
                  <span className="seats-field-label">Selected seats</span>
                  {sortedSelectedSeats.length > 0 ? (
                    <div className="seats-chip-list">
                      {sortedSelectedSeats.map((s) => (
                        <span
                          key={getSeatKey(s.row, s.number)}
                          className="seats-chip"
                        >
                          {formatSeatLabel(s)}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <p className="seats-empty-selection">
                      Tap green or yellow seats on the map to select.
                    </p>
                  )}
                </div>

                <div className="seats-summary-divider" />

                <div className="seats-summary-row">
                  <span className="seats-summary-label">Tickets</span>
                  <span className="seats-summary-value">
                    {sortedSelectedSeats.length}{" "}
                    {sortedSelectedSeats.length === 1 ? "ticket" : "tickets"}
                  </span>
                </div>

                <div className="seats-summary-total-row">
                  <span className="seats-total-label">Total</span>
                  <span className="seats-total-value">{totalFormatted}</span>
                </div>

                {(submitError || seatNotice) && (
                  <div role="alert" className="seats-inline-error">
                    {submitError || seatNotice}
                  </div>
                )}

                <button
                  type="button"
                  className="seats-primary-btn"
                  disabled={!canSelectSeats || !hasValidPrice || sortedSelectedSeats.length === 0}
                  onClick={handleProceedToCart}
                >
                  <span>{`Proceed to cart · ${totalFormatted}`}</span>
                  <ArrowRight size={18} />
                </button>

                <p className="seats-footnote">
                    Prices shown are based on adult tickets. You can select child
                    tickets in your cart. Seats are not reserved until checkout.
                </p>
              </aside>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
