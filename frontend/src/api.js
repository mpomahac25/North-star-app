const USE_ADMIN_MOCK = false; // Set to true to use mock data for admin dashboard

const MOCK_THEATRES = [
  {
    id: 1,
    name: "Rio Cinema Oulu",
    city: "Oulu",
    address: "Hallituskatu 11",
    timezone: "Europe/Helsinki",
    rooms: [
      { id: 1, theatreId: 1, name: "Room 1", capacity: 100 },
      { id: 2, theatreId: 1, name: "Room 2", capacity: 200 },
    ],
  },
  {
    id: 2,
    name: "Rio Cinema Tampere",
    city: "Tampere",
    address: "Hämeenkatu 14",
    timezone: "Europe/Helsinki",
    rooms: [
      { id: 3, theatreId: 2, name: "Room 1", capacity: 100 },
      { id: 4, theatreId: 2, name: "Room 2", capacity: 200 },
    ],
  },
];

const MOCK_LIBRARY_MOVIES = [
  {
    id: 1,
    imdbId: "tt9376612",
    title: "Shang-Chi",
    releaseYear: 2021,
    durationMinutes: 132,
    directors: ["Destin Daniel Cretton"],
    posterUrl:
      "https://m.media-amazon.com/images/M/MV5BNTliYjlkNDQtMjFlNS00NjgzLWFmMWEtYmM2Mzc2Zjg3ZjEyXkEyXkFqcGdeQXVyMTkxNjUyNQ@@._V1_SX300.jpg",
  },
  {
    id: 2,
    imdbId: "tt1825683",
    title: "Black Panther",
    releaseYear: 2018,
    durationMinutes: 134,
    directors: ["Ryan Coogler"],
    posterUrl:
      "https://m.media-amazon.com/images/M/MV5BMTg1MTY2MjYzNV5BMl5BanBnXkFtZTgwMTc4NTMwNDI@._V1_SX300.jpg",
  },
  {
    id: 3,
    imdbId: "tt0899043",
    title: "The Amateur",
    releaseYear: 2025,
    durationMinutes: 123,
    directors: ["James Hawes"],
    posterUrl:
      "https://m.media-amazon.com/images/M/MV5BYjhkZjM3ZWYtMjUxMS00YzhlLTkxZWYtM2QxMzQ1NzI2NWU1XkEyXkFqcGc@._V1_SX300.jpg",
  },
];

const MOCK_OMDB_CATALOG = [
  ...MOCK_LIBRARY_MOVIES,
  {
    id: null,
    imdbId: "tt15239678",
    title: "Dune: Part Two",
    releaseYear: 2024,
    durationMinutes: 166,
    directors: ["Denis Villeneuve"],
    posterUrl:
      "https://m.media-amazon.com/images/M/MV5BNTc0YmQxMjEtODI5MC00NjFiLTlkMWUtOGQ5NjFmYWUyZGViXkEyXkFqcGc@._V1_SX300.jpg",
  },
  {
    id: null,
    imdbId: "tt15398776",
    title: "Oppenheimer",
    releaseYear: 2023,
    durationMinutes: 180,
    directors: ["Christopher Nolan"],
    posterUrl:
      "https://m.media-amazon.com/images/M/MV5BMDBmYTZjNjUtN2M1MS00MTQ2LTk2ODgtNzc2M2QyZGE5NTVjXkEyXkFqcGdeQXVyNzAwMjU2MTY@._V1_SX300.jpg",
  },
  {
    id: null,
    imdbId: "tt0816692",
    title: "Interstellar",
    releaseYear: 2014,
    durationMinutes: 169,
    directors: ["Christopher Nolan"],
    posterUrl:
      "https://m.media-amazon.com/images/M/MV5BZjdkOTU3MDktN2IxOS00OGEyLWFmMjktY2FiMmZkNWIyODZiXkEyXkFqcGdeQXVyMTMxODk2OTU@._V1_SX300.jpg",
  },
];

const MOCK_SALES_SCREENINGS = [
  {
    id: 101,
    movieId: 1,
    movieTitle: "Shang-Chi",
    city: "Oulu",
    roomName: "Room 1",
    capacity: 100,
    dateKey: "today",
    dateLabel: "16.11.2026",
    showtime: "18:00",
    seatsSold: 68,
    revenue: 884.0,
  },
  {
    id: 102,
    movieId: 2,
    movieTitle: "Black Panther",
    city: "Tampere",
    roomName: "Room 2",
    capacity: 200,
    dateKey: "today",
    dateLabel: "16.11.2026",
    showtime: "20:00",
    seatsSold: 46,
    revenue: 601.0,
  },
  {
    id: 103,
    movieId: 3,
    movieTitle: "The Amateur",
    city: "Oulu",
    roomName: "Room 2",
    capacity: 200,
    dateKey: "tomorrow",
    dateLabel: "17.11.2026",
    showtime: "14:00",
    seatsSold: 32,
    revenue: 478.4,
  },
];

const MOCK_SCHEDULED_SCREENINGS = [
  {
    id: 201,
    movieId: 1,
    movieTitle: "Shang-Chi",
    roomId: 1,
    theatreName: "Rio Cinema Oulu",
    city: "Oulu",
    roomName: "Room 1",
    capacity: 100,
    date: "2026-11-16",
    startTime: "18:00",
    isFirstScreening: true,
    isUpcoming: true
  },
  {
    id: 202,
    movieId: 2,
    movieTitle: "Black Panther",
    roomId: 4,
    theatreName: "Rio Cinema Tampere",
    city: "Tampere",
    roomName: "Room 2",
    capacity: 200,
    date: "2026-11-16",
    startTime: "20:00",
    isFirstScreening: true,
    isUpcoming: true
  },
  {
    id: 203,
    movieId: 3,
    movieTitle: "The Amateur",
    roomId: 2,
    theatreName: "Rio Cinema Oulu",
    city: "Oulu",
    roomName: "Room 2",
    capacity: 200,
    date: "2026-11-17",
    startTime: "14:00",
    isFirstScreening: true,
    isUpcoming: true
  },
];

export async function apiRequest(url, options = {}) {
    const response = await fetch(url, {
        credentials: "same-origin",
        ...options,
        headers: {
            "Content-Type": "application/json",
            ...(options.headers || {}),
        },
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
        const error = new Error(
            data.error?.message ||
            (typeof data.error === "string" ? data.error : "Request failed.")
        );

        error.status = response.status;
        error.code = data.error?.code;

        throw error;
    }

    return data;
}

function getDateKeyFromIso(isoDate) {
  if (!isoDate) return "all";
  const now = new Date();
  const toIso = (d) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

  const todayStr = toIso(now);
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  const tomorrowStr = toIso(tomorrow);

  if (isoDate === todayStr) return "today";
  if (isoDate === tomorrowStr) return "tomorrow";
  return isoDate;
}

function normalizeOmdbSearchItem(item) {
  if (!item || typeof item !== "object") return null;
  const yearMatch = /\b(\d{4})\b/.exec(
    String(item.Year || item.releaseYear || ""),
  );
  const runtimeMatch = /^\s*(\d+)\s+min\b/i.exec(String(item.Runtime || ""));
  const directors = Array.isArray(item.directors)
    ? item.directors
    : typeof item.Director === "string" && item.Director !== "N/A"
      ? item.Director.split(",")
          .map((d) => d.trim())
          .filter(Boolean)
      : [];

  return {
    id: item.id ?? null,
    imdbId: item.imdbID || item.imdbId || "",
    title: item.Title || item.title || "",
    releaseYear: yearMatch ? Number(yearMatch[1]) : null,
    durationMinutes:
      item.durationMinutes ?? (runtimeMatch ? Number(runtimeMatch[1]) : null),
    directors,
    posterUrl:
      (item.Poster && item.Poster !== "N/A" ? item.Poster : null) ||
      item.posterUrl ||
      "https://placehold.co/300x450/18181b/d4af37?text=No+Poster",
  };
}

export async function fetchMovieList(
  { query = "", year, page = 1, limit = 20 } = {},
  signal,
) {
  const params = new URLSearchParams({
    page: String(page),
    limit: String(limit),
  });

  if (query.trim()) params.set("q", query.trim());
  if (year !== undefined) params.set("year", String(year));

  return apiRequest(`/api/movies?${params.toString()}`, { signal });
}

export async function fetchMovieDetails(movieId, signal) {
  return apiRequest(`/api/movies/${encodeURIComponent(movieId)}`, { signal });
}

export async function fetchMovieScreenings(movieId, signal) {
  return apiRequest(`/api/movies/${encodeURIComponent(movieId)}/screenings`, {
    signal,
  });
}

export async function fetchNowShowingMovies() {
  return apiRequest("/api/movies/now-showing", {
    headers: { Accept: "application/json" },
  });
}

export async function fetchScreeningSeats(
    screeningId,
    ticketCount = 1,
    signal,
) {
    return apiRequest(
        `/api/screenings/${encodeURIComponent(screeningId)}/seats?ticketCount=${ticketCount}`,
        { signal },
    );
}

export async function analyzeScreeningSeats(
    screeningId,
    selectedSeats,
    signal,
) {
    return apiRequest(
        `/api/screenings/${encodeURIComponent(screeningId)}/seats/analyze`,
        {
            method: "POST",
            body: JSON.stringify({ selectedSeats }),
            signal,
        },
    );
}

export async function fetchCurrentUser() {
  return apiRequest("/api/auth/me", {
    headers: { Accept: "application/json" },
  });
}

export async function updateCurrentUserProfile(displayName) {
  return apiRequest("/api/auth/profile", {
    method: "PATCH",
    body: JSON.stringify({ displayName }),
  });
}

export async function requestCurrentUserEmailChange(newEmail) {
  return apiRequest("/api/auth/email-change", {
    method: "POST",
    body: JSON.stringify({ newEmail }),
  });
}

export async function confirmCurrentUserEmailChange(token) {
  return apiRequest("/api/auth/email-change/confirm", {
    method: "POST",
    body: JSON.stringify({ token }),
  });
}

export async function fetchAdminLibraryMovies(
  { query = "", page = 1, limit = 20 } = {},
  signal,
) {
  if (USE_ADMIN_MOCK) {
    const cleaned = query.trim().toLowerCase();
    const matches = MOCK_LIBRARY_MOVIES.filter((movie) =>
      movie.title.toLowerCase().includes(cleaned),
    );
    const offset = (page - 1) * limit;
    return {
      items: structuredClone(matches.slice(offset, offset + limit)),
      total: matches.length,
      page,
      limit,
    };
  }
  return fetchMovieList({ query, page, limit }, signal);
}

export async function fetchAdminStoredMovie(imdbId, signal) {
  if (USE_ADMIN_MOCK) {
    return structuredClone(MOCK_LIBRARY_MOVIES.find((movie) => movie.imdbId === imdbId) ?? null);
  }
  try {
    const movie = await fetchMovieDetails(imdbId, signal);
    if (!movie?.id || movie.imdbId !== imdbId) {
      throw new Error("Could not verify movie in Rio library.");
    }
    return movie;
  } catch (error) {
    if (error.status === 404) return null;
    throw error;
  }
}

export async function fetchAdminDashboardInitialData() {
  if (USE_ADMIN_MOCK) {
    return {
      theatres: structuredClone(MOCK_THEATRES),
      omdbCatalog: structuredClone(MOCK_OMDB_CATALOG),
      salesScreenings: structuredClone(MOCK_SALES_SCREENINGS),
      scheduledScreenings: structuredClone(MOCK_SCHEDULED_SCREENINGS),
    };
  }

  const [sales, screenings, theatres] = await Promise.all([
    apiRequest("/api/admin/sales"),
    apiRequest("/api/admin/screenings"),
    apiRequest("/api/admin/theatres"),
  ]);

  const rawSales = Array.isArray(sales) ? sales : sales.items || [];
  const rawScreenings = Array.isArray(screenings)
    ? screenings
    : screenings.items || [];
  const rawTheatres = Array.isArray(theatres) ? theatres : theatres.items || [];

  return {
    theatres: rawTheatres,
    omdbCatalog: [],
    salesScreenings: rawSales.map((item) => ({
      ...item,
      dateKey: item.dateKey || getDateKeyFromIso(item.date),
    })),
    scheduledScreenings: rawScreenings,
  };
}

export async function createAdminTheatre(theatrePayload) {
  if (USE_ADMIN_MOCK) {
    return { ...theatrePayload, id: Date.now(), rooms: [] };
  }
  return apiRequest("/api/admin/theatres", {
    method: "POST",
    body: JSON.stringify(theatrePayload),
  });
}

export async function updateAdminTheatre(id, theatrePayload) {
  if (USE_ADMIN_MOCK) {
    return { ...theatrePayload, id, rooms: [] };
  }
  return apiRequest(`/api/admin/theatres/${encodeURIComponent(id)}`, {
    method: "PUT",
    body: JSON.stringify(theatrePayload),
  });
}

export async function deleteAdminTheatre(id) {
  if (USE_ADMIN_MOCK) {
    return { deleted: true, id };
  }
  return apiRequest(`/api/admin/theatres/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export async function createAdminRoom(theatreId, roomPayload) {
  if (USE_ADMIN_MOCK) {
    return { ...roomPayload, id: Date.now() };
  }
  return apiRequest(
    `/api/admin/theatres/${encodeURIComponent(theatreId)}/rooms`,
    {
      method: "POST",
      body: JSON.stringify(roomPayload),
    },
  );
}

export async function updateAdminRoom(id, roomPayload) {
  if (USE_ADMIN_MOCK) {
    return { ...roomPayload, id };
  }
  return apiRequest(`/api/admin/rooms/${encodeURIComponent(id)}`, {
    method: "PUT",
    body: JSON.stringify(roomPayload),
  });
}

export async function deleteAdminRoom(id) {
  if (USE_ADMIN_MOCK) {
    return { deleted: true, id };
  }
  return apiRequest(`/api/admin/rooms/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export async function searchAdminOmdbMovies(query) {
  if (USE_ADMIN_MOCK) {
    const cleaned = query.trim().toLowerCase();
    return MOCK_OMDB_CATALOG.filter(
      (m) =>
        m.title.toLowerCase().includes(cleaned) ||
        (m.imdbId && m.imdbId.toLowerCase().includes(cleaned)),
    );
  }

  const data = await apiRequest(
    `/api/admin/movies/search?q=${encodeURIComponent(query.trim())}`,
  );
  const list = Array.isArray(data?.Search) ? data.Search : [];
  return list.map(normalizeOmdbSearchItem).filter(Boolean);
}

export async function importMovieFromOmdb(moviePayload) {
  if (USE_ADMIN_MOCK) {
    const existing = MOCK_LIBRARY_MOVIES.find((movie) =>
      moviePayload.imdbId && movie.imdbId === moviePayload.imdbId,
    );
    if (existing) return structuredClone(existing);

    const savedMovie = { ...moviePayload, id: moviePayload.id ?? Date.now() };
    MOCK_LIBRARY_MOVIES.push(savedMovie);
    return structuredClone(savedMovie);
  }
  return apiRequest("/api/admin/movies/import", {
    method: "POST",
    body: JSON.stringify({
      imdbId: moviePayload.imdbId,
      title: moviePayload.title,
    }),
  });
}

export async function createAdminScreening(screeningPayload) {
  if (USE_ADMIN_MOCK) {
    return {
      ...screeningPayload,
      id: Date.now(),
    };
  }
  return apiRequest("/api/admin/screenings", {
    method: "POST",
    body: JSON.stringify(screeningPayload),
  });
}

export async function updateAdminScreening(id, screeningPayload) {
  if (USE_ADMIN_MOCK) {
    return {
      ...screeningPayload,
      id,
    };
  }
  return apiRequest(`/api/admin/screenings/${encodeURIComponent(id)}`, {
    method: "PUT",
    body: JSON.stringify(screeningPayload),
  });
}

export async function deleteAdminScreening(id) {
  if (USE_ADMIN_MOCK) {
    return { deleted: true, id };
  }

  return apiRequest(`/api/admin/screenings/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export async function createBookingBatch(payload) {
    return apiRequest("/api/bookings", {
        method: "POST",
        body: JSON.stringify(payload),
    });
}

export async function cancelBooking(
    bookingId,
    bookingAccessToken,
) {
    return apiRequest(
        `/api/bookings/${encodeURIComponent(bookingId)}/cancel`,
        {
            method: "POST",
            headers: bookingAccessToken
                ? {
                    "X-Booking-Token": bookingAccessToken,
                }
                : {},
        },
    );
}

export async function fetchCustomerBookings(signal) {
    return apiRequest("/api/bookings/mine", { signal });
}

export async function changeBookingSeats(bookingId, seats) {
    return apiRequest(`/api/bookings/${encodeURIComponent(bookingId)}/seats`, {
        method: "PUT",
        body: JSON.stringify({ seats }),
    });
}

export async function createPaymentCheckoutSession(bookings) {
    return apiRequest("/api/payments/checkout-sessions", {
        method: "POST",
        body: JSON.stringify({ bookings }),
    });
}

export async function fetchPaymentSessionStatus(sessionId, signal) {
    return apiRequest(
        `/api/payments/checkout-sessions/${encodeURIComponent(sessionId)}/status`,
        { signal },
    );
}
