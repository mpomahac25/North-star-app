import { test, expect } from "@playwright/test";

const poster = "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=";

const featuredMovies = [
    {
        id: 42,
        imdbId: "tt0780504",
        title: "Drive",
        releaseYear: 2011,
        posterUrl: poster,
    },
    {
        id: 43,
        imdbId: "tt3783958",
        title: "La La Land",
        releaseYear: 2016,
        posterUrl: poster,
    },
];

async function mockFeaturedMovies(page, body = featuredMovies, status = 200) {
    const responseBody = Array.isArray(body)
        ? {
              items: body,
              total: body.length,
              page: 1,
              limit: 8,
          }
        : body;

    await page.route(
        (url) => url.pathname === "/api/movies",
        (route) =>
            route.fulfill({
                status,
                contentType: "application/json",
                body: JSON.stringify(responseBody),
            }),
    );
}

const featuredTheatres = [
    {
        id: 1,
        name: "Rio Oulu",
        city: "Oulu",
        address: "Hallituskatu 11",
        rooms: [
            { id: 1, name: "Room 1", capacity: 100 },
            { id: 2, name: "Room 2", capacity: 200 },
        ],
    },
    {
        id: 2,
        name: "Rio Tampere",
        city: "Tampere",
        address: "Hämeenkatu 20",
        rooms: [{ id: 3, name: "Room 1", capacity: 100 }],
    },
];

async function mockTheatres(page, body = featuredTheatres, status = 200) {
    await page.route(
        (url) => url.pathname === "/api/theatres",
        (route) =>
            route.fulfill({
                status,
                contentType: "application/json",
                body: JSON.stringify(body),
            }),
    );
}

test.describe("Homepage", () => {
    test.beforeEach(async ({ page }) => {
        await mockTheatres(page);
    });

    test("Displays homepage content and movie information", async ({ page }) => {
        const movieRequest = page.waitForRequest(
            (request) => new URL(request.url()).pathname === "/api/movies",
        );

        await mockFeaturedMovies(page);
        await page.goto("/");

        const request = await movieRequest;
        const params = new URL(request.url()).searchParams;

        expect(params.get("page")).toBe("1");
        expect(params.get("limit")).toBe("8");

        await expect(page.getByRole("heading", { name: "Featured Movies" })).toBeVisible();

        await expect(page.locator(".cinema-card")).toHaveCount(2);

        const oulu = page.locator(".cinema-card").filter({
            has: page.getByRole("heading", { name: "Rio Oulu", exact: true }),
        });

        await expect(oulu.locator(".cinema-distance")).toHaveText("Oulu");
        await expect(oulu.locator(".cinema-status")).toHaveText("Hallituskatu 11");
        await expect(oulu.locator(".cinema-rating")).toHaveText("2 rooms");

        const tampere = page.locator(".cinema-card").filter({
            has: page.getByRole("heading", { name: "Rio Tampere", exact: true }),
        });

        await expect(tampere.locator(".cinema-distance")).toHaveText("Tampere");
        await expect(tampere.locator(".cinema-status")).toHaveText("Hämeenkatu 20");
        await expect(tampere.locator(".cinema-rating")).toHaveText("1 room");
    });

    test("Displays a maximum of eight featured movies", async ({ page }) => {
        const movies = Array.from({ length: 10 }, (_, index) => ({
            id: 100 + index,
            imdbId: `tt${1000000 + index}`,
            title: `Movie ${index + 1}`,
            releaseYear: 2026,
            posterUrl: poster,
        }));

        await mockFeaturedMovies(page, movies);
        await page.goto("/");

        await expect(page.locator(".movie-card-coming")).toHaveCount(8);

        await expect(page.getByRole("heading", { name: "Movie 8" })).toBeVisible();

        await expect(page.getByRole("heading", { name: "Movie 9" })).toHaveCount(0);

        await page
            .getByRole("heading", {
                name: "Movie 8",
                exact: true,
            })
            .click();

        await expect(page).toHaveURL(/\/details\/107$/);
    });

    test("Displays an empty-state message when no movies are available", async ({ page }) => {
        await mockFeaturedMovies(page, []);
        await page.goto("/");

        await expect(
            page.getByRole("status").filter({ hasText: "No movies available." }),
        ).toBeVisible();

        await expect(page.locator(".movie-card-coming")).toHaveCount(0);
    });

    test("Displays a loading state while waiting for the API", async ({ page }) => {
        let releaseResponse;

        const responseGate = new Promise((resolve) => {
            releaseResponse = resolve;
        });

        await page.route(
            (url) => url.pathname === "/api/movies",
            async (route) => {
                await responseGate;

                await route.fulfill({
                    status: 200,
                    contentType: "application/json",
                    body: JSON.stringify({
                        items: featuredMovies,
                        total: featuredMovies.length,
                        page: 1,
                        limit: 8,
                    }),
                });
            },
        );

        try {
            await page.goto("/");

            await expect(
                page.getByRole("status").filter({ hasText: "Loading movies" }),
            ).toBeVisible();

            await expect(page.locator(".movie-card-coming")).toHaveCount(0);
        } finally {
            releaseResponse();
        }

        await expect(page.locator(".movie-card-coming")).toHaveCount(2);

        await expect(page.getByRole("status").filter({ hasText: "Loading movies" })).toHaveCount(0);

        const drive = page.locator(".movie-card-coming").filter({
            has: page.getByRole("heading", { name: "Drive", exact: true }),
        });

        await drive.click();

        await expect(page).toHaveURL(/\/details\/42$/);
    });

    for (const { status, code } of [
        { status: 502, code: "MOVIES_SERVICE_ERROR" },
        { status: 503, code: "MOVIES_SERVICE_UNAVAILABLE" },
    ]) {
        test(`Handles HTTP ${status} API errors`, async ({ page }) => {
            await mockFeaturedMovies(
                page,
                {
                    error: {
                        code,
                        message: "The movies service is unavailable.",
                    },
                },
                status,
            );

            await page.goto("/");

            await expect(page.getByRole("alert")).toHaveText(
                "Could not load movies. Please try again later.",
            );

            await expect(page.locator(".movie-card-coming")).toHaveCount(0);
        });
    }

    test("Handles network failures", async ({ page }) => {
        await page.route(
            (url) => url.pathname === "/api/movies",
            (route) => route.abort("failed"),
        );

        await page.goto("/");

        await expect(page.getByRole("alert")).toHaveText(
            "Could not load movies. Please try again later.",
        );

        await expect(page.locator(".movie-card-coming")).toHaveCount(0);
    });

    test("Handles malformed JSON responses", async ({ page }) => {
        await page.route(
            (url) => url.pathname === "/api/movies",
            (route) =>
                route.fulfill({
                    status: 200,
                    contentType: "application/json",
                    body: "{invalid-json",
                }),
        );

        await page.goto("/");

        await expect(page.getByRole("alert")).toHaveText(
            "Could not load movies. Please try again later.",
        );
    });

    test("Rejects responses with an invalid catalog structure", async ({ page }) => {
        await mockFeaturedMovies(page, {
            movies: featuredMovies,
        });

        await page.goto("/");

        await expect(page.getByRole("alert")).toHaveText(
            "Could not load movies. Please try again later.",
        );

        await expect(page.locator(".movie-card-coming")).toHaveCount(0);
    });

    test("Handles malformed movie entries gracefully", async ({ page }) => {
        await mockFeaturedMovies(page, [featuredMovies[0], null]);

        await page.goto("/");

        await expect(page.getByRole("alert")).toHaveText(
            "Could not load movies. Please try again later.",
        );

        await expect(page.locator(".movie-card-coming")).toHaveCount(0);
    });

    test("Displays movies without posters", async ({ page }) => {
        await mockFeaturedMovies(page, [
            {
                id: 42,
                imdbId: "tt0780504",
                title: "Drive",
                releaseYear: 2011,
                posterUrl: null,
            },
        ]);

        await page.goto("/");

        const movieCard = page.locator(".movie-card-coming");

        await expect(movieCard).toHaveCount(1);

        await expect(movieCard.getByRole("heading", { name: "Drive" })).toBeVisible();

        await expect(movieCard.locator(".release-date")).toHaveText("2011");
        await expect(movieCard.locator("img")).toHaveCount(0);
    });

    test("Navigates between featured movies and supports browser history", async ({ page }) => {
        await page.setViewportSize({
            width: 1280,
            height: 800,
        });

        await mockFeaturedMovies(page);
        await page.goto("/");

        const drive = page.locator(".movie-card-coming").filter({
            has: page.getByRole("heading", { name: "Drive", exact: true }),
        });

        await drive.locator(".poster-wrapper").click();

        await expect(page).toHaveURL(/\/details\/42$/);

        await page.goBack();

        await expect(page.getByRole("heading", { name: "Featured Movies" })).toBeVisible();

        const laLaLand = page.locator(".movie-card-coming").filter({
            has: page.getByRole("heading", { name: "La La Land", exact: true }),
        });

        await laLaLand.locator(".movie-card-footer").click();

        await expect(page).toHaveURL(/\/details\/43$/);
    });

    test("Navigates to movie details from a mobile card without a poster", async ({ page }) => {
        await page.setViewportSize({
            width: 390,
            height: 844,
        });

        await mockFeaturedMovies(page, [
            {
                ...featuredMovies[1],
                posterUrl: null,
            },
        ]);

        await page.goto("/");

        const movieCard = page.locator(".movie-card-coming");

        await expect(movieCard).toHaveCount(1);
        await expect(movieCard.locator("img")).toHaveCount(0);

        await movieCard
            .getByRole("heading", {
                name: "La La Land",
                exact: true,
            })
            .click();

        await expect(page).toHaveURL(/\/details\/43$/);
    });

    for (const [scenario, id] of [
        ["missing", undefined],
        ["zero", 0],
        ["negative", -1],
        ["fractional", 1.5],
    ]) {
        test(`Rejects featured movie data with a ${scenario} database ID`, async ({ page }) => {
            const invalidMovie = {
                ...featuredMovies[1],
            };

            if (id === undefined) {
                delete invalidMovie.id;
            } else {
                invalidMovie.id = id;
            }

            await mockFeaturedMovies(page, [featuredMovies[0], invalidMovie]);

            await page.goto("/", { waitUntil: "domcontentloaded" });

            await expect(page.getByRole("alert")).toHaveText(
                "Could not load movies. Please try again later.",
            );

            await expect(page.locator(".movie-card-coming")).toHaveCount(0);
        });
    }

    test("Displays an empty-state message when no theatres are available", async ({ page }) => {
        await mockFeaturedMovies(page);
        await mockTheatres(page, []);
        await page.goto("/");

        await expect(
            page.getByRole("status").filter({ hasText: "No theatres available." }),
        ).toBeVisible();

        await expect(page.locator(".cinema-card")).toHaveCount(0);
    });

    test("Displays a loading state while waiting for theatres", async ({ page }) => {
        let releaseResponse;

        const responseGate = new Promise((resolve) => {
            releaseResponse = resolve;
        });

        await mockFeaturedMovies(page);
        await page.route(
            (url) => url.pathname === "/api/theatres",
            async (route) => {
                await responseGate;

                await route.fulfill({
                    status: 200,
                    contentType: "application/json",
                    body: JSON.stringify(featuredTheatres),
                });
            },
        );

        try {
            await page.goto("/");

            await expect(
                page.getByRole("status").filter({ hasText: "Loading theatres" }),
            ).toBeVisible();

            await expect(page.locator(".cinema-card")).toHaveCount(0);
        } finally {
            releaseResponse();
        }

        await expect(page.locator(".cinema-card")).toHaveCount(2);

        await expect(page.getByRole("status").filter({ hasText: "Loading theatres" })).toHaveCount(
            0,
        );
    });

    for (const status of [500, 503]) {
        test(`Handles HTTP ${status} errors when loading theatres`, async ({ page }) => {
            await mockFeaturedMovies(page);
            await mockTheatres(
                page,
                {
                    error: {
                        code: "THEATRES_READ_FAILED",
                        message: "Could not load theatres from the database.",
                    },
                },
                status,
            );

            await page.goto("/");

            await expect(page.getByRole("alert")).toHaveText(
                "Could not load theatres. Please try again later.",
            );

            await expect(page.locator(".cinema-card")).toHaveCount(0);
        });
    }

    test("Handles network failures when loading theatres", async ({ page }) => {
        await mockFeaturedMovies(page);
        await page.route(
            (url) => url.pathname === "/api/theatres",
            (route) => route.abort("failed"),
        );

        await page.goto("/");

        await expect(page.getByRole("alert")).toHaveText(
            "Could not load theatres. Please try again later.",
        );

        await expect(page.locator(".cinema-card")).toHaveCount(0);
    });

    test("Rejects non-array theatre responses", async ({ page }) => {
        await mockFeaturedMovies(page);
        await mockTheatres(page, { theatres: featuredTheatres });

        await page.goto("/");

        await expect(page.getByRole("alert")).toHaveText(
            "Could not load theatres. Please try again later.",
        );

        await expect(page.locator(".cinema-card")).toHaveCount(0);
    });

    for (const [scenario, invalidTheatre] of [
        ["missing id", { ...featuredTheatres[0], id: undefined }],
        ["zero id", { ...featuredTheatres[0], id: 0 }],
        ["negative id", { ...featuredTheatres[0], id: -1 }],
        ["missing name", { ...featuredTheatres[0], name: "" }],
        ["missing city", { ...featuredTheatres[0], city: "" }],
        ["missing address", { ...featuredTheatres[0], address: "" }],
    ]) {
        test(`Rejects theatre data with ${scenario}`, async ({ page }) => {
            await mockFeaturedMovies(page);
            await mockTheatres(page, [invalidTheatre]);

            await page.goto("/");

            await expect(page.getByRole("alert")).toHaveText(
                "Could not load theatres. Please try again later.",
            );

            await expect(page.locator(".cinema-card")).toHaveCount(0);
        });
    }
});
