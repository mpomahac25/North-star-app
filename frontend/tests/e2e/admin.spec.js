import { expect, test } from "@playwright/test";

function localIsoDate(daysOffset = 0) {
    const date = new Date();
    date.setDate(date.getDate() + daysOffset);
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
}

function formatFinnishDate(isoDate) {
    const [year, month, day] = isoDate.split("-");
    return `${day}.${month}.${year}`;
}

async function setupStatefulAdminApi(
    page,
    { authMode = "admin", duplicateOuluRooms = false, largeCatalog = false } = {},
) {
    const todayIso = localIsoDate(0);
    const laterIso = localIsoDate(4);

    await page.route("**/api/auth/me", async (route) => {
        if (authMode === "guest") {
            await route.fulfill({
                status: 401,
                contentType: "application/json",
                body: JSON.stringify({
                    error: { code: "UNAUTHENTICATED", message: "Not signed in." },
                }),
            });
            return;
        }

        if (authMode === "customer") {
            await route.fulfill({
                status: 200,
                contentType: "application/json",
                body: JSON.stringify({
                    user: {
                        id: 2,
                        username: "customer",
                        email: "customer@riocinema.fi",
                        isAdmin: false,
                    },
                }),
            });
            return;
        }

        await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
                user: {
                    id: 1,
                    username: "admin",
                    email: "admin@riocinema.fi",
                    isAdmin: true,
                },
            }),
        });
    });

    let nextTheatreId = 3;
    let nextRoomId = 5;
    let theatres = [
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

    if (duplicateOuluRooms) {
        const theatreId = nextTheatreId++;

        theatres.push({
            id: theatreId,
            name: "Rio Cinema Oulu Central",
            city: "Oulu",
            address: "Testikatu 25",
            timezone: "Europe/Helsinki",
            rooms: [
                {
                    id: nextRoomId++,
                    theatreId,
                    name: "Room 1",
                    capacity: 150,
                },
            ],
        });
    }

    const resolveRoom = (roomId) => {
        for (const theatre of theatres) {
            const room = theatre.rooms.find(
                (room) => room.id === Number(roomId),
            );

            if (room) {
                return {
                    roomId: room.id,
                    theatreName: theatre.name,
                    city: theatre.city,
                    roomName: room.name,
                    capacity: room.capacity,
                };
            }
        }

        return null;
    };

    await page.route("**/api/admin/theatres**", async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        const method = request.method();
        const roomsMatch = url.pathname.match(/\/api\/admin\/theatres\/(\d+)\/rooms$/);
        const theatreIdMatch = url.pathname.match(/\/api\/admin\/theatres\/(\d+)$/);

        if (roomsMatch && method === "POST") {
            const theatreId = Number(roomsMatch[1]);
            const payload = request.postDataJSON() || {};
            const theatre = theatres.find((t) => t.id === theatreId);
            if (!theatre) {
                await route.fulfill({
                    status: 404,
                    contentType: "application/json",
                    body: JSON.stringify({
                        error: { code: "THEATRE_NOT_FOUND", message: "Not found" },
                    }),
                });
                return;
            }
            const createdRoom = {
                id: nextRoomId++,
                theatreId,
                name: payload.name,
                capacity: Number(payload.capacity),
            };
            theatre.rooms.push(createdRoom);
            await route.fulfill({
                status: 201,
                contentType: "application/json",
                body: JSON.stringify(createdRoom),
            });
            return;
        }

        if (theatreIdMatch && method === "PUT") {
            const theatreId = Number(theatreIdMatch[1]);
            const payload = request.postDataJSON() || {};
            const theatre = theatres.find((t) => t.id === theatreId);
            if (theatre) {
                theatre.name = payload.name;
                theatre.city = payload.city;
                theatre.address = payload.address;
            }
            await route.fulfill({
                status: 200,
                contentType: "application/json",
                body: JSON.stringify(theatre),
            });
            return;
        }

        if (theatreIdMatch && method === "DELETE") {
            const theatreId = Number(theatreIdMatch[1]);
            theatres = theatres.filter((t) => t.id !== theatreId);
            await route.fulfill({
                status: 200,
                contentType: "application/json",
                body: JSON.stringify({ deleted: true, id: theatreId }),
            });
            return;
        }

        if (method === "POST") {
            const payload = request.postDataJSON() || {};
            const createdTheatre = {
                id: nextTheatreId++,
                name: payload.name,
                city: payload.city,
                address: payload.address,
                timezone: "Europe/Helsinki",
                rooms: [],
            };
            theatres.push(createdTheatre);
            await route.fulfill({
                status: 201,
                contentType: "application/json",
                body: JSON.stringify(createdTheatre),
            });
            return;
        }

        await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify(theatres),
        });
    });

    await page.route("**/api/admin/rooms/*", async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        const method = request.method();
        const roomId = Number(url.pathname.split("/").pop());

        if (method === "PUT") {
            const payload = request.postDataJSON() || {};
            let updatedRoom = null;
            for (const theatre of theatres) {
                const room = theatre.rooms.find((r) => r.id === roomId);
                if (room) {
                    room.name = payload.name;
                    room.capacity = Number(payload.capacity);
                    updatedRoom = room;
                }
            }
            await route.fulfill({
                status: 200,
                contentType: "application/json",
                body: JSON.stringify(updatedRoom),
            });
            return;
        }

        if (method === "DELETE") {
            for (const theatre of theatres) {
                theatre.rooms = theatre.rooms.filter((r) => r.id !== roomId);
            }
            await route.fulfill({
                status: 200,
                contentType: "application/json",
                body: JSON.stringify({ deleted: true, id: roomId }),
            });
            return;
        }

        await route.continue();
    });

    const movies = [
        {
            id: 1,
            imdbId: "tt9376612",
            imdb_id: "tt9376612",
            title: "Shang-Chi",
            durationMinutes: 132,
            duration_minutes: 132,
        },
        {
            id: 2,
            imdbId: "tt1825683",
            imdb_id: "tt1825683",
            title: "Black Panther",
            durationMinutes: 134,
            duration_minutes: 134,
        },
        {
            id: 3,
            imdbId: "tt1375666",
            imdb_id: "tt1375666",
            title: "Inception",
            durationMinutes: 148,
            duration_minutes: 148,
        },
    ];

    let screenings = [
        {
            id: 101,
            movieId: 1,
            movieTitle: "Shang-Chi",
            city: "Oulu",
            roomName: "Room 1",
            roomId: 1,
            theatreName: "Rio Cinema Oulu",
            capacity: 100,
            date: todayIso,
            startTime: "18:00",
            showtime: "18:00",
            ticketPrice: 13.0,
            isFirstScreening: false,
            seatsSold: 68,
            revenue: 884.0,
        },
        {
            id: 102,
            movieId: 2,
            movieTitle: "Black Panther",
            city: "Tampere",
            roomName: "Room 2",
            roomId: 4,
            theatreName: "Rio Cinema Tampere",
            capacity: 200,
            date: todayIso,
            startTime: "19:30",
            showtime: "19:30",
            ticketPrice: 13.0,
            isFirstScreening: false,
            seatsSold: 46,
            revenue: 601.0,
        },
        {
            id: 103,
            movieId: 3,
            movieTitle: "Inception",
            city: "Oulu",
            roomName: "Room 2",
            roomId: 2,
            theatreName: "Rio Cinema Oulu",
            capacity: 200,
            date: laterIso,
            startTime: "20:00",
            showtime: "20:00",
            ticketPrice: 14.95,
            isFirstScreening: true,
            seatsSold: 32,
            revenue: 478.4,
        },
    ];

    if (largeCatalog) {
        movies.push(...Array.from({ length: 105 }, (_, index) => ({
            id: index + 4,
            imdbId: `tt${String(index + 4).padStart(7, "0")}`,
            title: `Catalog Fixture ${String(index + 1).padStart(3, "0")}`,
            releaseYear: 2026,
            durationMinutes: 100,
        })));
        movies.push({
            id: 109,
            imdbId: "tt9999991",
            title: "Dune: Part Two",
            releaseYear: 1984,
            durationMinutes: 120,
        });
    }

    let nextMovieId = Math.max(...movies.map((movie) => movie.id)) + 1;
    let nextScreeningId = 104;

    function recalculateMockPremierePrices() {
        const screeningsByMovie = new Map();

        // Group screenings by movie.
        for (const screening of screenings) {
            if (!screeningsByMovie.has(screening.movieId)) {
                screeningsByMovie.set(screening.movieId, []);
            }

            screeningsByMovie.get(screening.movieId).push(screening);
        }

        // Determine the chronologically earliest screening for each movie.
        for (const movieScreenings of screeningsByMovie.values()) {
            movieScreenings.sort((a, b) => {
                const startA = `${a.date}T${a.startTime}`;
                const startB = `${b.date}T${b.startTime}`;

                const timeComparison = startA.localeCompare(startB);

                if (timeComparison !== 0) {
                    return timeComparison;
                }

                // Match the backend's deterministic tie-breaker.
                return a.id - b.id;
            });

            // Only the earliest screening receives premiere pricing.
            movieScreenings.forEach((screening, index) => {
                const isPremiere = index === 0;

                screening.ticketPrice = isPremiere ? 14.95 : 13.0;
                screening.isFirstScreening = isPremiere;
            });
        }
    }

    // Normalize initial fixture prices before any API requests.
    recalculateMockPremierePrices();

    await page.route(/\/api\/movies(?:\/(?:tt\d+|\d+))?(?:\?.*)?$/, async (route) => {
        const url = new URL(route.request().url());
        const idMatch = url.pathname.match(/^\/api\/movies\/(tt\d+|\d+)$/);

        if (idMatch) {
            const movie = movies.find(
                (movie) => String(movie.id) === idMatch[1] || movie.imdbId === idMatch[1],
            );
            await route.fulfill({
                status: movie ? 200 : 404,
                contentType: "application/json",
                body: JSON.stringify(movie ?? {
                    error: { code: "MOVIE_NOT_FOUND", message: "Movie was not found." },
                }),
            });
            return;
        }

        if (url.pathname !== "/api/movies") {
            await route.fallback();
            return;
        }

        const query = (url.searchParams.get("q") || "").trim().toLowerCase();
        const pageNumber = Number(url.searchParams.get("page") || 1);
        const limit = Number(url.searchParams.get("limit") || 20);
        const offset = (pageNumber - 1) * limit;
        const matching = movies
            .filter((movie) => movie.title.toLowerCase().includes(query))
            .sort((a, b) =>
                (b.releaseYear ?? 0) - (a.releaseYear ?? 0) ||
                a.title.localeCompare(b.title) || a.id - b.id,
            );

        await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
                items: matching.slice(offset, offset + limit),
                total: matching.length,
                page: pageNumber,
                limit,
            }),
        });
    });

    await page.route("**/api/admin/movies/search**", async (route) => {
        const url = new URL(route.request().url());
        const query = (url.searchParams.get("q") || "").trim().toLowerCase();

        const movieData = query.includes("shang")
            ? {
                  Title: "Shang-Chi",
                  Year: "2021",
                  imdbID: "tt9376612",
                  Type: "movie",
              }
            : {
                  Title: "Dune: Part Two",
                  Year: "2024",
                  imdbID: "tt15239678",
                  Type: "movie",
              };

        await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify(/^tt\d+$/i.test(query) ? movieData : { Search: [movieData] }),
        });
    });

    await page.route("**/api/admin/movies/import", async (route) => {
        const body = route.request().postDataJSON() || {};
        const title = body.title || "Dune: Part Two";
        const imdbId = body.imdbId || "tt15239678";

        const existing = movies.find(
            (m) => m.imdbId === imdbId,
        );
        if (existing) {
            await route.fulfill({
                status: 200,
                contentType: "application/json",
                body: JSON.stringify(existing),
            });
            return;
        }

        const imported = {
            id: nextMovieId++,
            imdbId,
            imdb_id: imdbId,
            title,
            durationMinutes: 166,
            duration_minutes: 166,
            ...(largeCatalog ? { releaseYear: 2024 } : {}),
        };
        movies.push(imported);

        await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify(imported),
        });
    });

    await page.route("**/api/admin/sales", async (route) => {
        await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify(screenings),
        });
    });

    await page.route("**/api/admin/screenings**", async (route) => {
        const request = route.request();
        const method = request.method();
        const url = new URL(request.url());
        const idMatch = url.pathname.match(/\/api\/admin\/screenings\/(\d+)$/);

        if (method === "GET") {
            await route.fulfill({
                status: 200,
                contentType: "application/json",
                body: JSON.stringify(
                    screenings.map((screening) => ({
                        ...screening,
                        isUpcoming: true,
                    })),
                ),
            });
            return;
        }

        if (method === "POST") {
            const payload = request.postDataJSON() || {};

            const movie = movies.find(
                (movie) => movie.id === Number(payload.movieId),
            );

            const room = resolveRoom(payload.roomId);

            if (!room) {
                await route.fulfill({
                    status: 404,
                    contentType: "application/json",
                    body: JSON.stringify({
                        error: {
                            code: "ROOM_NOT_FOUND",
                            message: "Selected room was not found.",
                        },
                    }),
                });

                return;
            }

            if (!movie) {
                await route.fulfill({
                    status: 404,
                    contentType: "application/json",
                    body: JSON.stringify({
                        error: {
                            code: "MOVIE_NOT_FOUND",
                            message: "Selected movie was not found.",
                        },
                    }),
                });

                return;
            }

            const isFirst = !screenings.some(
                (screening) => screening.movieId === movie.id,
            );

            const created = {
                id: nextScreeningId++,
                movieId: movie.id,
                movieTitle: movie.title,
                ...room,
                date: payload.date,
                startTime: payload.startTime,
                showtime: payload.startTime,
                ticketPrice: isFirst ? 14.95 : 13.0,
                isFirstScreening: isFirst,
                seatsSold: 0,
                revenue: 0,
            };

            screenings.push(created);

            recalculateMockPremierePrices();

            await route.fulfill({
                status: 201,
                contentType: "application/json",
                body: JSON.stringify(created),
            });

            return;
        }

        if (method === "PUT" && idMatch) {
            const targetId = Number(idMatch[1]);
            const payload = request.postDataJSON() || {};

            const index = screenings.findIndex(
                (screening) => screening.id === targetId,
            );

            if (index === -1) {
                await route.fulfill({
                    status: 404,
                    contentType: "application/json",
                    body: JSON.stringify({
                        error: {
                            code: "SCREENING_NOT_FOUND",
                            message: "Screening was not found.",
                        },
                    }),
                });

                return;
            }

            const room = resolveRoom(payload.roomId);

            if (!room) {
                await route.fulfill({
                    status: 404,
                    contentType: "application/json",
                    body: JSON.stringify({
                        error: {
                            code: "ROOM_NOT_FOUND",
                            message: "Selected room was not found.",
                        },
                    }),
                });

                return;
            }

            const movie = movies.find(
                (movie) => movie.id === Number(payload.movieId),
            );

            if (!movie) {
                await route.fulfill({
                    status: 404,
                    contentType: "application/json",
                    body: JSON.stringify({
                        error: {
                            code: "MOVIE_NOT_FOUND",
                            message: "Selected movie was not found.",
                        },
                    }),
                });

                return;
            }

            const isFirst = !screenings.some(
                (screening) =>
                    screening.movieId === movie.id &&
                    screening.id !== targetId,
            );

            screenings[index] = {
                ...screenings[index],
                movieId: movie.id,
                movieTitle: movie.title,
                ...room,
                date: payload.date,
                startTime: payload.startTime,
                showtime: payload.startTime,
                ticketPrice: isFirst ? 14.95 : 13.0,
                isFirstScreening: isFirst,
            };

            recalculateMockPremierePrices();

            await route.fulfill({
                status: 200,
                contentType: "application/json",
                body: JSON.stringify(screenings[index]),
            });

            return;
        }

        if (method === "DELETE" && idMatch) {
            const targetId = Number(idMatch[1]);
            screenings = screenings.filter((s) => s.id !== targetId);

            recalculateMockPremierePrices();

            await route.fulfill({
                status: 200,
                contentType: "application/json",
                body: JSON.stringify({ deleted: true, id: targetId }),
            });
        }
    });
}

test.describe("Admin Dashboard", () => {
    test("Enforces admin access control on /admin for guests, non-admins, and admins", async ({
        page,
    }) => {
        await setupStatefulAdminApi(page, { authMode: "guest" });
        await page.goto("/admin");
        await expect(page).toHaveURL(/\/login$/);

        await page.unrouteAll({ behavior: "ignoreErrors" });
        await setupStatefulAdminApi(page, { authMode: "customer" });
        await page.goto("/admin");
        await expect(
            page.getByText("Access denied. Administrator privileges are required."),
        ).toBeVisible();
        await expect(page.getByRole("heading", { name: "Rio Cinema dashboard" })).toHaveCount(0);

        await page.unrouteAll({ behavior: "ignoreErrors" });
        await setupStatefulAdminApi(page, { authMode: "admin" });
        await page.goto("/admin");
        await expect(page.getByRole("heading", { name: "Rio Cinema dashboard" })).toBeVisible();
    });

    test("Displays sections, navigation tabs, and owner seat #1 rule on desktop and mobile", async ({
        page,
    }) => {
        await setupStatefulAdminApi(page);
        await page.setViewportSize({ width: 1280, height: 800 });
        await page.goto("/admin");

        await expect(page.getByRole("heading", { name: "Rio Cinema dashboard" })).toBeVisible();
        await expect(page.getByRole("heading", { name: "1. Sales Overview" })).toBeVisible();
        await expect(page.getByRole("heading", { name: "2. Movies & Screenings" })).toBeVisible();

        const nav = page.locator(".admin-section-tabs");
        await expect(nav.getByRole("button", { name: "1. Sales Overview" })).toBeVisible();
        await expect(nav.getByRole("button", { name: "2. Movies & Screenings" })).toBeVisible();

        await expect(
            page.getByText(
                "Seat #1 is permanently reserved for the owner in every screening and is not included in seats sold.",
            ),
        ).toBeVisible();

        await page.setViewportSize({ width: 390, height: 844 });

        await expect(page.getByRole("heading", { name: "1. Sales Overview" })).toBeVisible();
        await expect(page.getByRole("heading", { name: "2. Movies & Screenings" })).toBeVisible();

        const hasHorizontalScroll = await page.evaluate(
            () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
        );
        expect(hasHorizontalScroll).toBe(false);
    });

    test("Calculates sales KPIs and filters screenings by location and date", async ({ page }) => {
        await setupStatefulAdminApi(page);
        await page.setViewportSize({ width: 1280, height: 800 });
        await page.goto("/admin");

        const kpiCards = page.locator(".admin-kpi-card");
        const revenueCard = kpiCards.first();
        const seatsCard = kpiCards.nth(1);
        const salesTable = page.locator("#sales-overview .admin-table");

        await expect(revenueCard.locator(".admin-kpi-value")).toHaveText("€1,485.00");
        await expect(seatsCard.locator(".admin-kpi-value")).toHaveText("114 seats");
        await expect(salesTable.locator("tbody tr")).toHaveCount(2);

        const locationSelect = page.getByRole("combobox", { name: "Location" });
        const dateSelect = page.getByRole("combobox", { name: "Date" });

        await locationSelect.selectOption("Oulu");
        await expect(revenueCard.locator(".admin-kpi-value")).toHaveText("€884.00");
        await expect(seatsCard.locator(".admin-kpi-value")).toHaveText("68 seats");
        await expect(salesTable.locator("tbody tr")).toHaveCount(1);
        await expect(salesTable.locator("tbody tr").first()).toContainText("Shang-Chi");

        await locationSelect.selectOption("All Locations");
        await dateSelect.selectOption("all");
        await expect(revenueCard.locator(".admin-kpi-value")).toHaveText("€1,963.40");
        await expect(seatsCard.locator(".admin-kpi-value")).toHaveText("146 seats");
        await expect(salesTable.locator("tbody tr")).toHaveCount(3);

        await locationSelect.selectOption("Tampere");
        await dateSelect.selectOption("tomorrow");
        await expect(revenueCard.locator(".admin-kpi-value")).toHaveText("€0.00");
        await expect(seatsCard.locator(".admin-kpi-value")).toHaveText("0 seats");
        await expect(salesTable.locator("tbody tr")).toHaveCount(1);
        await expect(salesTable.locator("tbody tr").first()).toHaveText(
            "No screenings match the selected filter.",
        );
    });

    test("Calculates doors open and advertising timeline from screening start time", async ({
        page,
    }) => {
        await setupStatefulAdminApi(page);
        await page.setViewportSize({ width: 1280, height: 800 });
        await page.goto("/admin");

        const timeline = page.locator(".admin-rules-timeline");
        const startTimeInput = page.getByLabel("Start Time");

        await expect(timeline).toHaveText("Doors 17:33 · Ads 17:48 · Movie 18:00");

        await startTimeInput.fill("20:30");
        await expect(timeline).toHaveText("Doors 20:03 · Ads 20:18 · Movie 20:30");

        await startTimeInput.fill("00:10");
        await expect(timeline).toHaveText("Doors 23:43 · Ads 23:58 · Movie 00:10");
    });

    test("Imports a new movie into the Rio library and prevents duplicate imports", async ({
        page,
    }) => {
        await setupStatefulAdminApi(page);
        await page.setViewportSize({ width: 1280, height: 800 });
        await page.goto("/admin");

        const librarySelect = page.getByLabel("Movie · from Rio library");
        const importButton = page.getByRole("button", {
            name: "Import to Rio Database",
        });

        await expect(librarySelect.locator("option")).toHaveCount(3);

        await page.getByLabel("Search OMDb by title or IMDb ID").fill("Shang-Chi");
        await expect(page.locator(".admin-omdb-title")).toHaveText("Shang-Chi");

        await importButton.click();
        await expect(page.getByRole("status")).toContainText(
            '"Shang-Chi" is already in your Rio movie library.',
        );
        await expect(librarySelect.locator("option")).toHaveCount(3);

        await page.getByLabel("Search OMDb by title or IMDb ID").fill("Dune");
        await expect(page.locator(".admin-omdb-title")).toHaveText("Dune: Part Two");

        await importButton.click();
        await expect(page.getByRole("status")).toContainText(
            'Imported "Dune: Part Two" into Rio Database.',
        );
        await expect(librarySelect.locator("option")).toHaveCount(4);
        await expect(librarySelect.locator("option:checked")).toHaveText("Dune: Part Two");
    });

    test("Searches and paginates a large Rio library without losing the selected movie", async ({
        page,
    }) => {
        await setupStatefulAdminApi(page, { largeCatalog: true });
        await page.setViewportSize({ width: 1280, height: 800 });
        await page.goto("/admin");

        const librarySelect = page.getByLabel("Movie · from Rio library");
        const search = page.getByLabel("Search Rio movie library");
        const next = page.getByRole("button", { name: "Next movies" });
        const previous = page.getByRole("button", { name: "Previous movies" });

        await expect(page.getByText("109 movies found · Page 1 of 6")).toBeVisible();
        await expect(librarySelect.locator("option")).toHaveCount(20);
        await expect(previous).toBeDisabled();
        await expect(librarySelect.locator('option[value="1"]')).toHaveCount(0);

        await next.click();
        await expect(page.getByText("109 movies found · Page 2 of 6")).toBeVisible();
        await expect(librarySelect.locator('option[value="24"]')).toHaveCount(1);
        await previous.click();
        await expect(page.getByText("109 movies found · Page 1 of 6")).toBeVisible();

        await search.fill("Shang-Chi");
        await expect(page.getByText("1 movie found · Page 1 of 1")).toBeVisible();
        await librarySelect.selectOption("1");
        await expect(librarySelect).toHaveValue("1");

        await search.fill("Nonexistent catalog movie");
        await expect(page.getByText("No matching movies.")).toBeVisible();
        await expect(librarySelect).toHaveValue("1");

        await search.fill("");
        await expect(page.getByText("109 movies found · Page 1 of 6")).toBeVisible();
        await expect(librarySelect).toHaveValue("1");
        await expect(librarySelect.locator("option:checked")).toHaveText("Shang-Chi");

        await page.locator("#movies-screenings").getByLabel("Date").fill(localIsoDate(7));
        await page.getByLabel("Start Time").fill("19:00");
        await page.getByRole("button", { name: "Schedule Screening" }).click();
        await expect(page.getByRole("status")).toContainText('Scheduled "Shang-Chi"');

        const inceptionRow = page.locator("#movies-screenings .admin-table tbody tr")
            .filter({ hasText: "Inception" });
        await inceptionRow.getByRole("button", { name: "Edit" }).click();
        await expect(librarySelect).toHaveValue("3");
        await expect(librarySelect.locator("option:checked")).toHaveText("Inception");
        await page.getByLabel("Start Time").fill("21:00");
        await page.getByRole("button", { name: "Save Screening Changes" }).click();
        await expect(page.getByRole("status")).toContainText('Updated screening for "Inception"');
        await expect(inceptionRow).toContainText("21:00");
    });

    test("Imports and schedules an older movie outside the first 100 movies", async ({ page }) => {
        await setupStatefulAdminApi(page, { largeCatalog: true });
        await page.setViewportSize({ width: 1280, height: 800 });
        await page.goto("/admin");

        const librarySelect = page.getByLabel("Movie · from Rio library");
        const omdbSearch = page.getByLabel("Search OMDb by title or IMDb ID");
        const importButton = page.getByRole("button", { name: "Import to Rio Database" });

        await expect(page.getByText("109 movies found · Page 1 of 6")).toBeVisible();
        await expect(librarySelect.locator('option[value="1"]')).toHaveCount(0);

        await omdbSearch.fill("Shang-Chi");
        await expect(page.getByText("Movie preview · In Rio library")).toBeVisible();
        await importButton.click();
        await expect(page.getByRole("status")).toContainText(
            '"Shang-Chi" is already in your Rio movie library.',
        );
        await expect(librarySelect).toHaveValue("1");

        await omdbSearch.fill("Dune");
        await expect(page.locator(".admin-omdb-title")).toHaveText("Dune: Part Two");
        await expect(page.getByText("Movie preview · Not imported")).toBeVisible();
        await importButton.click();
        await expect(page.getByRole("status")).toContainText(
            'Imported "Dune: Part Two" into Rio Database.',
        );
        await expect(page.getByText("110 movies found · Page 1 of 6")).toBeVisible();
        await expect(librarySelect).toHaveValue("110");
        await expect(librarySelect.locator("option:checked")).toHaveText("Dune: Part Two (2024)");

        await page.locator("#movies-screenings").getByLabel("Date").fill(localIsoDate(7));
        await page.getByRole("button", { name: "Schedule Screening" }).click();
        await expect(page.getByRole("status")).toContainText('Scheduled "Dune: Part Two"');

        await page.reload();
        await expect(page.getByText("110 movies found · Page 1 of 6")).toBeVisible();
        await expect(librarySelect.locator('option[value="110"]')).toHaveCount(0);
        await page.getByLabel("Search Rio movie library").fill("Dune: Part Two");
        await expect(page.getByText("2 movies found · Page 1 of 1")).toBeVisible();
        await expect(librarySelect.locator('option[value="109"]')).toHaveText("Dune: Part Two (1984)");
        await expect(librarySelect.locator('option[value="110"]')).toHaveText("Dune: Part Two (2024)");
    });

    test("Schedules a new screening with automatic premiere surcharge and preserves owner seat #1", async ({
        page,
    }) => {
        await setupStatefulAdminApi(page);
        await page.setViewportSize({ width: 1280, height: 800 });
        await page.goto("/admin");

        const futureDate = localIsoDate(7);
        const scheduledTable = page.locator("#movies-screenings .admin-table");
        await expect(scheduledTable.locator("tbody tr")).toHaveCount(3);

        await page
            .getByLabel("Movie · from Rio library")
            .selectOption({ label: "Black Panther" });

        // The existing Black Panther screening is at 19:30.
        // A proposed screening at 21:45 is therefore not the premiere.
        await page.getByLabel("Start Time").fill("21:45");

        await expect(
            page.getByText("Standard Screening Pricing"),
        ).toBeVisible();

        await page.getByLabel("Search OMDb by title or IMDb ID").fill("Dune");
        await page.getByRole("button", { name: "Import to Rio Database" }).click();
        await expect(page.getByText("Premiere Screening (Automatic)")).toBeVisible();

        await page
            .getByRole("group", { name: "Location" })
            .getByRole("button", { name: "Tampere" })
            .click();
        await page
            .getByRole("group", { name: "Screening Room" })
            .getByRole("button", { name: /Room 1/ })
            .click();

        await page.locator("#movies-screenings").getByLabel("Date").fill(futureDate);
        await page.getByLabel("Start Time").fill("19:15");

        await page.getByRole("button", { name: "Schedule Screening" }).click();

        await expect(page.getByRole("status")).toContainText(
            'Scheduled "Dune: Part Two" in Tampere (Room 1) at 19:15. Seat #1 permanently reserved for owner.',
        );

        const rows = scheduledTable.locator("tbody tr");
        await expect(rows).toHaveCount(4);

        const createdRow = rows.nth(3);
        await expect(createdRow).toContainText("Dune: Part Two");
        await expect(createdRow).toContainText("Tampere");
        await expect(createdRow).toContainText("Room 1 (100 seats)");
        await expect(createdRow).toContainText(`${formatFinnishDate(futureDate)} · 19:15`);
        await expect(createdRow).toContainText("+15% premiere");
    });

    test("Reassigns premiere pricing when screenings are created, edited, and deleted", async ({
        page,
    }) => {
        await setupStatefulAdminApi(page);
        await page.setViewportSize({ width: 1280, height: 800 });
        await page.goto("/admin");

        const screeningDate = localIsoDate(7);

        const scheduledTable = page.locator(
            "#movies-screenings .admin-table",
        );

        // --------------------------------------------------
        // 1. Import a new movie.
        // --------------------------------------------------

        await page
            .getByLabel("Search OMDb by title or IMDb ID")
            .fill("Dune");

        await page
            .getByRole("button", { name: "Import to Rio Database" })
            .click();

        await expect(
            page
                .getByLabel("Movie · from Rio library")
                .locator("option:checked"),
        ).toHaveText("Dune: Part Two");

        await page
            .locator("#movies-screenings")
            .getByLabel("Date")
            .fill(screeningDate);

        // --------------------------------------------------
        // 2. Create the first screening at 21:00.
        // --------------------------------------------------

        await page
            .getByRole("group", { name: "Location" })
            .getByRole("button", { name: "Tampere" })
            .click();

        await page
            .getByRole("group", { name: "Screening Room" })
            .getByRole("button", { name: /Room 1/ })
            .click();

        await page.getByLabel("Start Time").fill("21:00");

        await expect(
            page.getByText("Premiere Screening (Automatic)"),
        ).toBeVisible();

        await page
            .getByRole("button", { name: "Schedule Screening" })
            .click();

        const duneRows = scheduledTable
            .locator("tbody tr")
            .filter({ hasText: "Dune: Part Two" });

        const tampereRow = duneRows.filter({
            hasText: "Tampere",
        });

        await expect(duneRows).toHaveCount(1);
        await expect(tampereRow).toContainText("+15% premiere");

        // --------------------------------------------------
        // 3. Create an earlier screening at 17:00.
        // --------------------------------------------------

        await page
            .getByRole("group", { name: "Location" })
            .getByRole("button", { name: "Oulu" })
            .click();

        await page
            .getByRole("group", { name: "Screening Room" })
            .getByRole("button", { name: /Room 2/ })
            .click();

        // First check that a later screening receives standard pricing.
        await page.getByLabel("Start Time").fill("22:30");

        await expect(
            page.getByText("Standard Screening Pricing"),
        ).toBeVisible();

        // Moving the proposed time earlier should change the preview.
        await page.getByLabel("Start Time").fill("17:00");

        await expect(
            page.getByText("Premiere Screening (Automatic)"),
        ).toBeVisible();

        await page
            .getByRole("button", { name: "Schedule Screening" })
            .click();

        const ouluRow = duneRows.filter({
            hasText: "Oulu",
        });

        await expect(duneRows).toHaveCount(2);

        // The new 17:00 screening becomes the premiere.
        await expect(ouluRow).toContainText("+15% premiere");

        // The original 21:00 screening loses premiere pricing.
        await expect(tampereRow).toContainText("Standard");

        // --------------------------------------------------
        // 4. Move the 17:00 screening to 23:00.
        // --------------------------------------------------

        await ouluRow
            .getByRole("button", { name: "Edit" })
            .click();

        await page.getByLabel("Start Time").fill("23:00");

        await expect(
            page.getByText("Standard Screening Pricing"),
        ).toBeVisible();

        await page
            .getByRole("button", { name: "Save Screening Changes" })
            .click();

        // The original 21:00 screening becomes the premiere again.
        await expect(tampereRow).toContainText("+15% premiere");

        // The moved 23:00 screening receives standard pricing.
        await expect(ouluRow).toContainText("Standard");

        // --------------------------------------------------
        // 5. Delete the 21:00 premiere.
        // --------------------------------------------------

        await tampereRow
            .getByRole("button", { name: "Delete" })
            .click();

        await expect(duneRows).toHaveCount(1);

        // The remaining 23:00 screening becomes the premiere.
        await expect(ouluRow).toContainText("+15% premiere");
    });

    test("selects the correct theatre when two rooms share the same name", async ({
        page,
    }) => {
        await setupStatefulAdminApi(page, {
            duplicateOuluRooms: true,
        });

        await page.goto("/admin");

        const roomGroup = page.getByRole("group", {
            name: "Screening Room",
        });

        const targetRoom = roomGroup.getByRole("button", {
            name: /Rio Cinema Oulu Central/,
        });

        await expect(targetRoom).toBeVisible();

        // Select Room 1 belonging to the second Oulu theatre.
        await targetRoom.click();

        await page
            .locator("#movies-screenings")
            .getByLabel("Date")
            .fill(localIsoDate(7));

        // Capture the actual request sent by the frontend.
        const requestPromise = page.waitForRequest(
            (request) =>
                request.method() === "POST" &&
                new URL(request.url()).pathname === "/api/admin/screenings",
        );

        await page.getByRole("button", {
            name: "Schedule Screening",
        }).click();

        const request = await requestPromise;
        const payload = request.postDataJSON();

        // The second theatre's Room 1 must be selected.
        expect(payload.roomId).toBe(5);

        // Names and locations must not be used as identifiers.
        expect(payload).not.toHaveProperty("city");
        expect(payload).not.toHaveProperty("roomName");

        // Verify the created screening displays the correct theatre.
        const scheduledTable = page.locator(
            "#movies-screenings .admin-table",
        );

        const createdRow = scheduledTable
            .locator("tbody tr")
            .filter({
                hasText: "Rio Cinema Oulu Central",
            });

        await expect(createdRow).toHaveCount(1);

        await expect(createdRow).toContainText("Room 1");
        await expect(createdRow).toContainText("150 seats");
    });

    test("Edits an existing scheduled screening and supports cancelling edits", async ({
        page,
    }) => {
        await setupStatefulAdminApi(page);
        await page.setViewportSize({ width: 1280, height: 800 });
        await page.goto("/admin");

        const scheduledTable = page.locator("#movies-screenings .admin-table");
        const firstRow = scheduledTable.locator("tbody tr").first();

        await firstRow.getByRole("button", { name: "Edit" }).click();
        await expect(page.getByRole("heading", { name: "Edit scheduled screening" })).toBeVisible();

        await page.getByRole("button", { name: "Cancel Edit" }).click();
        await expect(page.getByRole("heading", { name: "Schedule a screening" })).toBeVisible();
        await expect(scheduledTable.locator("tbody tr")).toHaveCount(3);

        await firstRow.getByRole("button", { name: "Edit" }).click();
        await page
            .getByRole("group", { name: "Screening Room" })
            .getByRole("button", { name: /Room 2/ })
            .click();
        await page.getByLabel("Start Time").fill("21:00");

        await page.getByRole("button", { name: "Save Screening Changes" }).click();

        await expect(page.getByRole("status")).toContainText(
            'Updated screening for "Shang-Chi" in Oulu (Room 2). Seat #1 remains reserved for owner.',
        );
        await expect(scheduledTable.locator("tbody tr")).toHaveCount(3);
        await expect(firstRow).toContainText("Room 2 (200 seats)");
        await expect(firstRow).toContainText(`${formatFinnishDate(localIsoDate(0))} · 21:00`);
        await expect(firstRow).toContainText("+15% premiere");
    });

    test("Deletes a scheduled screening and updates the upcoming count", async ({ page }) => {
        await setupStatefulAdminApi(page);
        await page.setViewportSize({ width: 1280, height: 800 });
        await page.goto("/admin");

        const scheduledTable = page.locator("#movies-screenings .admin-table");
        await expect(scheduledTable.locator("tbody tr")).toHaveCount(3);
        await expect(page.getByText("3 upcoming screenings")).toBeVisible();

        const targetRow = scheduledTable.locator("tbody tr").filter({ hasText: "Black Panther" });
        await targetRow.getByRole("button", { name: "Delete" }).click();

        await expect(page.getByRole("status")).toContainText(
            'Removed screening for "Black Panther".',
        );
        await expect(scheduledTable.locator("tbody tr")).toHaveCount(2);
        await expect(
            scheduledTable.locator("tbody tr").filter({
                hasText: "Black Panther",
            }),
        ).toHaveCount(0);
        await expect(page.getByText("2 upcoming screenings")).toBeVisible();
    });

    test("Surfaces backend overlap and sales-protection errors in the UI", async ({ page }) => {
        await setupStatefulAdminApi(page);

        await page.route("**/api/admin/screenings", async (route) => {
            if (route.request().method() === "POST") {
                await route.fulfill({
                    status: 409,
                    contentType: "application/json",
                    body: JSON.stringify({
                        error: {
                            code: "SCREENING_OVERLAP",
                            message:
                                "This room already has another screening scheduled during that time.",
                        },
                    }),
                });
                return;
            }
            await route.fallback();
        });

        await page.route("**/api/admin/screenings/*", async (route) => {
            if (route.request().method() === "DELETE") {
                await route.fulfill({
                    status: 409,
                    contentType: "application/json",
                    body: JSON.stringify({
                        error: {
                            code: "SCREENING_HAS_SALES",
                            message: "Cannot delete a screening that already has sold tickets.",
                        },
                    }),
                });
                return;
            }
            await route.fallback();
        });

        await page.setViewportSize({ width: 1280, height: 800 });
        await page.goto("/admin");

        await page.getByRole("button", { name: "Schedule Screening" }).click();
        await expect(
            page.getByText("This room already has another screening scheduled during that time."),
        ).toBeVisible();

        const scheduledTable = page.locator("#movies-screenings .admin-table");
        await scheduledTable
            .locator("tbody tr")
            .first()
            .getByRole("button", { name: "Delete" })
            .click();
        await expect(
            page.getByText("Cannot delete a screening that already has sold tickets."),
        ).toBeVisible();
        await expect(scheduledTable.locator("tbody tr")).toHaveCount(3);
    });

    test("Shows a pricing conflict when customer reservations prevent premiere repricing", async ({
        page,
    }) => {
        await setupStatefulAdminApi(page);

        const errorMessage =
            "Cannot change premiere pricing because an affected screening already has customer reservations.";

        // Override only the screening creation endpoint.
        await page.route("**/api/admin/screenings", async (route) => {
            if (route.request().method() !== "POST") {
                await route.fallback();
                return;
            }

            await route.fulfill({
                status: 409,
                contentType: "application/json",
                body: JSON.stringify({
                    error: {
                        code: "PREMIERE_PRICE_LOCKED",
                        message: errorMessage,
                    },
                }),
            });
        });

        await page.setViewportSize({
            width: 1280,
            height: 800,
        });

        await page.goto("/admin");

        const scheduledTable = page.locator(
            "#movies-screenings .admin-table",
        );

        await expect(
            scheduledTable.locator("tbody tr"),
        ).toHaveCount(3);

        await page
            .getByRole("button", { name: "Schedule Screening" })
            .click();

        // The backend error should be displayed to the administrator.
        await expect(
            page.getByRole("status"),
        ).toContainText(errorMessage);

        // No additional screening should have been created.
        await expect(
            scheduledTable.locator("tbody tr"),
        ).toHaveCount(3);
    });

    test("Real backend rejects unauthenticated requests to /api/admin/* with 401", async ({
        page,
    }) => {
        const [salesRes, screeningsRes] = await Promise.all([
            page.request.get("/api/admin/sales"),
            page.request.get("/api/admin/screenings"),
        ]);

        expect(salesRes.status()).toBe(401);
        expect(screeningsRes.status()).toBe(401);

        expect(await salesRes.json()).toEqual({
            error: {
                code: "UNAUTHENTICATED",
                message: "Authentication required.",
            },
        });
    });

    test("Creates a new theatre and room in the UI and schedules a screening in it", async ({
        page,
    }) => {
        await setupStatefulAdminApi(page);
        await page.setViewportSize({ width: 1280, height: 800 });
        await page.goto("/admin");

        await page.getByLabel("Theatre Name").fill("Rio Helsinki");
        await page.getByLabel("City", { exact: true }).fill("Helsinki");
        await page.getByLabel("Street Address").fill("Mannerheimintie 1");
        await page.getByRole("button", { name: "Add Theatre" }).click();

        await expect(page.getByRole("status")).toContainText(
            'Added theatre "Rio Helsinki" (Helsinki).',
        );

        await page.getByLabel("Room name for Rio Helsinki").fill("Hall A");
        await page.getByLabel("Seat capacity for Rio Helsinki").fill("140");
        await page.getByRole("button", { name: "Add Room" }).last().click();

        await expect(page.getByRole("status")).toContainText(
            'Added room "Hall A" (140 seats) to Rio Helsinki.',
        );

        await page
            .getByRole("group", { name: "Location" })
            .getByRole("button", { name: "Helsinki" })
            .click();
        await page
            .getByRole("group", { name: "Screening Room" })
            .getByRole("button", { name: /Hall A/ })
            .click();

        await page.getByRole("button", { name: "Schedule Screening" }).click();
        await expect(page.getByRole("status")).toContainText("Helsinki (Hall A)");
    });
});
