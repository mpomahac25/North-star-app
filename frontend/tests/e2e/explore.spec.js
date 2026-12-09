import { test, expect } from "@playwright/test";

const poster = "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=";

const searchResults = {
    items: [
        {
            id: 42,
            imdbId: "tt0780504",
            title: "Drive",
            releaseYear: 2011,
            posterUrl: poster,
        },
        {
            id: 43,
            imdbId: "tt1234567",
            title: "Drive Again",
            releaseYear: 2026,
            posterUrl: null,
        },
    ],
    total: 2,
    page: 1,
    limit: 10,
};

const duneResults = {
    items: [
        {
            id: 44,
            imdbId: "tt1160419",
            title: "Dune",
            releaseYear: 2021,
            posterUrl: poster,
        },
    ],
    total: 1,
    page: 1,
    limit: 10,
};

const nowShowingMovies = [
    {
        ...searchResults.items[0],
        screenings: [
            {
                id: 1,
                startTime: "2030-12-01T18:00:00.000Z",
                theatreName: "Rio Oulu",
                city: "Oulu",
            },
            {
                id: 2,
                startTime: "2030-12-02T18:30:00.000Z",
                theatreName: "Rio Tampere",
                city: "Tampere",
            },
        ],
    },
    {
        ...searchResults.items[1],
        screenings: [
            {
                id: 3,
                startTime: "2030-12-03T18:00:00.000Z",
                theatreName: "Rio Oulu",
                city: "Oulu",
            },
            {
                id: 4,
                startTime: "2030-12-04T18:30:00.000Z",
                theatreName: "Rio Tampere",
                city: "Tampere",
            },
        ],
    },
];

async function mockSearch(page, body = searchResults, status = 200) {
    await page.route(
        (url) => url.pathname === "/api/movies",
        (route) =>
            route.fulfill({
                status,
                contentType: "application/json",
                body: JSON.stringify(body),
            }),
    );
}

function createPageResults(pageNumber, totalResults = 25) {
    const start = (pageNumber - 1) * 10;
    const count = Math.max(0, Math.min(10, totalResults - start));

    return {
        items: Array.from({ length: count }, (_, index) => {
            const number = start + index + 1;

            return {
                id: 1000 + number,
                imdbId: `tt${1000000 + number}`,
                title: `Movie ${number}`,
                releaseYear: 2026,
                posterUrl: poster,
            };
        }),
        total: totalResults,
        page: pageNumber,
        limit: 10,
    };
}

async function fulfillJson(route, body, status = 200) {
    await route.fulfill({
        status,
        contentType: "application/json",
        body: JSON.stringify(body),
    });
}

// Might need to be updated based on actual implementation
function pageButton(page, number) {
    return page.getByRole("button", {
        name: String(number),
        exact: true,
    });
}

test.describe("Explore Page", () => {
    test("Displays the default movie grid and filter tabs", async ({ page }) => {
        let receivedQuery = null;
        let receivedPage = null;
        let receivedLimit = null;
        let showingRequests = 0;

        await page.route(
            (url) => url.pathname === "/api/movies",
            (route) => {
                const url = new URL(route.request().url());
                receivedQuery = url.searchParams.get("q");
                receivedPage = url.searchParams.get("page");
                receivedLimit = url.searchParams.get("limit");

                return route.fulfill({
                    status: 200,
                    contentType: "application/json",
                    body: JSON.stringify(searchResults),
                });
            },
        );

        await page.route(
            (url) => url.pathname === "/api/movies/now-showing",
            (route) => {
                showingRequests++;

                return route.fulfill({
                    status: 200,
                    contentType: "application/json",
                    body: JSON.stringify(nowShowingMovies),
                });
            },
        );

        await page.goto("/explore");

        await expect(page.getByRole("heading", { name: "Explore movies" })).toBeVisible();

        await expect(page.locator(".explore-card")).toHaveCount(2);

        expect(receivedQuery).toBeNull();
        expect(receivedPage).toBe("1");
        expect(receivedLimit).toBe("10");

        await expect(page.getByRole("button", { name: "All movies" })).toBeVisible();
        await expect(page.getByRole("button", { name: "Now showing" })).toBeVisible();

        await page.getByRole("button", { name: "Now showing" }).click();

        await expect(page.locator(".screening-badge")).toHaveCount(4);
        await expect(page.locator(".explore-card")).toHaveCount(2);

        for (const card of await page.locator(".explore-card").all()) {
            await expect(card.locator(".screening-badge")).toHaveCount(2);
        }

        expect(showingRequests).toBe(1);

        await expect(page.locator(".screening-badge").first())
            .toHaveText(/Oulu.*20:00/);

        await expect(page.locator(".screening-badge").nth(1))
            .toHaveText(/Tampere.*20:30/);
    });

    test("Displays search results and sends correct query parameters", async ({ page }) => {
        let receivedQuery = null;
        let receivedPage = null;
        let receivedLimit = null;

        await page.route(
            (url) => url.pathname === "/api/movies",
            (route) => {
                const url = new URL(route.request().url());

                receivedQuery = url.searchParams.get("q");
                receivedPage = url.searchParams.get("page");
                receivedLimit = url.searchParams.get("limit");

                return route.fulfill({
                    status: 200,
                    contentType: "application/json",
                    body: JSON.stringify(searchResults),
                });
            },
        );

        await page.goto("/explore?search=drive");

        await expect(page.locator(".explore-card")).toHaveCount(2);

        expect(receivedQuery).toBe("drive");
        expect(receivedPage).toBe("1");
        expect(receivedLimit).toBe("10");

        const drive = page.locator(".explore-card").filter({
            has: page.getByRole("heading", { name: "Drive", exact: true }),
        });

        await expect(drive).toBeVisible();
        await expect(drive.locator(".explore-movie-meta")).toHaveText("2011");
        await expect(drive.locator("img")).toHaveAttribute("src", poster);

        const secondMovie = page.locator(".explore-card").filter({
            has: page.getByRole("heading", { name: "Drive Again" }),
        });

        await expect(secondMovie.locator(".explore-movie-meta")).toHaveText("2026");
        await expect(secondMovie.locator("img")).toHaveCount(0);
    });

    test("Displays a message when no movies match the search", async ({ page }) => {
        await mockSearch(page, {
            items: [],
            total: 0,
            page: 1,
            limit: 10,
        });

        await page.goto("/explore?search=nonexistent");

        await expect(page.getByText('No movies found for "nonexistent".')).toBeVisible();

        await expect(page.locator(".explore-card")).toHaveCount(0);

        await expect(page.locator(".pagination-container")).toHaveCount(0);
    });

    test("Displays a loading state while searching", async ({ page }) => {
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
                    body: JSON.stringify(searchResults),
                });
            },
        );

        await page.goto("/explore?search=drive");

        await expect(page.getByRole("status").filter({ hasText: "Loading movies" })).toBeVisible();

        await expect(page.locator(".explore-card")).toHaveCount(0);

        releaseResponse();

        await expect(page.locator(".explore-card")).toHaveCount(2);

        await expect(page.locator(".pagination-container")).toHaveCount(0);

        await expect(page.getByRole("status").filter({ hasText: "Loading movies" })).toHaveCount(0);
    });

    for (const { status, code } of [
        { status: 400, code: "INVALID_SEARCH_QUERY" },
        { status: 404, code: "MOVIE_NOT_FOUND" },
        { status: 503, code: "MOVIES_SERVICE_UNAVAILABLE" },
    ]) {
        test(`Handles HTTP ${status} search errors`, async ({ page }) => {
            await mockSearch(
                page,
                {
                    error: {
                        code,
                        message: "The movie search could not be completed.",
                    },
                },
                status,
            );

            await page.goto("/explore?search=drive");

            await expect(page.getByRole("alert")).toHaveText(
                "Could not load movies. Please try again later.",
            );

            await expect(page.locator(".explore-card")).toHaveCount(0);
        });
    }

    test("Handles network failures", async ({ page }) => {
        await page.route(
            (url) => url.pathname === "/api/movies",
            (route) => route.abort("failed"),
        );

        await page.goto("/explore?search=drive");

        await expect(page.getByRole("alert")).toHaveText(
            "Could not load movies. Please try again later.",
        );

        await expect(page.locator(".explore-card")).toHaveCount(0);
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

        await page.goto("/explore?search=drive");

        await expect(page.getByRole("alert")).toHaveText(
            "Could not load movies. Please try again later.",
        );
    });

    test("Rejects an invalid items property", async ({ page }) => {
        await mockSearch(page, {
            items: {
                id: 42,
                title: "Drive",
            },
            total: 1,
            page: 1,
            limit: 10,
        });

        await page.goto("/explore?search=drive");

        await expect(page.getByRole("alert")).toHaveText(
            "Could not load movies. Please try again later.",
        );

        await expect(page.locator(".explore-card")).toHaveCount(0);
    });

    test("Rejects successful responses missing the items property", async ({ page }) => {
        await mockSearch(page, {
            total: 2,
            page: 1,
            limit: 10,
        });

        await page.goto("/explore?search=drive");

        await expect(page.getByRole("alert")).toHaveText(
            "Could not load movies. Please try again later.",
        );

        await expect(page.locator(".explore-card")).toHaveCount(0);
    });

    test("Updates results when the search query changes", async ({ page }) => {
        await page.setViewportSize({
            width: 1280,
            height: 800,
        });

        const receivedQueries = [];

        await page.route(
            (url) => url.pathname === "/api/movies",
            (route) => {
                const url = new URL(route.request().url());
                const query = url.searchParams.get("q");

                receivedQueries.push(query);

                const results = query === "dune" ? duneResults : searchResults;

                return route.fulfill({
                    status: 200,
                    contentType: "application/json",
                    body: JSON.stringify(results),
                });
            },
        );

        await page.goto("/explore?search=drive");

        await expect(page.getByRole("heading", { name: "Drive", exact: true })).toBeVisible();

        const searchInput = page.locator(".top-nav-search input");

        await searchInput.fill("Dune");
        await searchInput.press("Enter");

        await expect(page).toHaveURL(/\/explore\?search=dune$/);

        await expect(page.getByRole("heading", { name: "Dune", exact: true })).toBeVisible();

        await expect(page.getByRole("heading", { name: "Drive", exact: true })).toHaveCount(0);

        expect(receivedQueries).toContain("drive");
        expect(receivedQueries).toContain("dune");
    });

    test("Ignores results from an outdated search request", async ({ page }) => {
        await page.setViewportSize({
            width: 1280,
            height: 800,
        });

        let releaseOldRequest;
        let oldRequestStarted;
        let oldRequestFinished;

        const oldRequestGate = new Promise((resolve) => {
            releaseOldRequest = resolve;
        });

        const oldRequestStartedPromise = new Promise((resolve) => {
            oldRequestStarted = resolve;
        });

        const oldRequestFinishedPromise = new Promise((resolve) => {
            oldRequestFinished = resolve;
        });

        await page.route(
            (url) => url.pathname === "/api/movies",
            async (route) => {
                const url = new URL(route.request().url());
                const query = url.searchParams.get("q");

                if (query === "drive") {
                    oldRequestStarted();

                    await oldRequestGate;

                    try {
                        await route.fulfill({
                            status: 200,
                            contentType: "application/json",
                            body: JSON.stringify(searchResults),
                        });
                    } catch {
                        // The browser may have already cancelled this request.
                    } finally {
                        oldRequestFinished();
                    }

                    return;
                }

                await route.fulfill({
                    status: 200,
                    contentType: "application/json",
                    body: JSON.stringify(duneResults),
                });
            },
        );

        await page.goto("/explore?search=drive");

        await oldRequestStartedPromise;

        const searchInput = page.locator(".top-nav-search input");

        await searchInput.fill("Dune");
        await searchInput.press("Enter");

        await expect(page.getByRole("heading", { name: "Dune", exact: true })).toBeVisible();

        releaseOldRequest();

        await oldRequestFinishedPromise;

        await expect(page.getByRole("heading", { name: "Dune", exact: true })).toBeVisible();

        await expect(page.getByRole("heading", { name: "Drive", exact: true })).toHaveCount(0);
    });

    test("Ignores outdated page requests after the search changes", async ({ page }) => {
        await page.setViewportSize({
            width: 1280,
            height: 800,
        });

        let releaseOldRequest;
        let oldRequestStarted;
        let oldRequestFinished;

        const responseGate = new Promise((resolve) => {
            releaseOldRequest = resolve;
        });

        const requestStarted = new Promise((resolve) => {
            oldRequestStarted = resolve;
        });

        const requestFinished = new Promise((resolve) => {
            oldRequestFinished = resolve;
        });

        await page.route(
            (url) => url.pathname === "/api/movies",
            async (route) => {
                const url = new URL(route.request().url());

                const query = url.searchParams.get("q");
                const pageNumber = Number(url.searchParams.get("page"));

                if (query === "movie" && pageNumber === 2) {
                    oldRequestStarted();

                    await responseGate;

                    try {
                        await fulfillJson(route, createPageResults(2, 20));
                    } catch {
                        // The browser may have already cancelled this request.
                    } finally {
                        oldRequestFinished();
                    }

                    return;
                }

                if (query === "dune") {
                    await fulfillJson(route, duneResults);
                    return;
                }

                await fulfillJson(route, createPageResults(1, 20));
            },
        );

        await page.goto("/explore?search=movie");

        const cards = page.locator(".explore-card");

        await expect(cards).toHaveCount(10);

        await pageButton(page, 2).click();

        await requestStarted;

        const searchInput = page.locator(".top-nav-search input");

        try {
            await searchInput.fill("Dune");
            await searchInput.press("Enter");

            await expect(page).toHaveURL(/\/explore\?search=dune$/);

            await expect(page.getByRole("heading", { name: "Dune", exact: true })).toBeVisible();
        } finally {
            releaseOldRequest();
        }

        await requestFinished;

        await expect(cards).toHaveCount(1);

        await expect(page.getByRole("heading", { name: "Dune", exact: true })).toBeVisible();

        await expect(page.getByRole("heading", { name: "Movie 11", exact: true })).toHaveCount(0);
    });

    test("Replaces displayed movies when navigating between numbered pages", async ({ page }) => {
        const requestedPages = [];

        await page.route(
            (url) => url.pathname === "/api/movies",
            async (route) => {
                const url = new URL(route.request().url());
                const pageNumber = Number(url.searchParams.get("page"));

                requestedPages.push({
                    query: url.searchParams.get("q"),
                    page: pageNumber,
                    limit: url.searchParams.get("limit"),
                });

                await fulfillJson(route, createPageResults(pageNumber, 25));
            },
        );

        await page.goto("/explore?search=movie");

        const titles = page.locator(".explore-card .explore-movie-title");

        await expect(titles).toHaveText(
            Array.from({ length: 10 }, (_, index) => `Movie ${index + 1}`),
        );

        await expect(
            page.locator(".pagination-container .btn-page.active"),
        ).toHaveText("1");

        await pageButton(page, 2).click();

        await expect(titles).toHaveText(
            Array.from({ length: 10 }, (_, index) => `Movie ${index + 11}`),
        );

        await expect(
            page.locator(".pagination-container .btn-page.active"),
        ).toHaveText("2");

        await pageButton(page, 3).click();

        await expect(titles).toHaveText(
            Array.from({ length: 5 }, (_, index) => `Movie ${index + 21}`),
        );

        await expect(
            page.locator(".pagination-container .btn-page.active"),
        ).toHaveText("3");

        await expect(pageButton(page, 4)).toHaveCount(0);

        await pageButton(page, 1).click();

        await expect(titles).toHaveText(
            Array.from({ length: 10 }, (_, index) => `Movie ${index + 1}`),
        );

        await expect(
            page.locator(".pagination-container .btn-page.active"),
        ).toHaveText("1");

        await expect(page).toHaveURL(/\/explore\?search=movie$/);

        expect(
            requestedPages.filter(({ page: pageNumber }) => pageNumber > 1),
        ).toEqual([
            {
                query: "movie",
                page: 2,
                limit: "10",
            },
            {
                query: "movie",
                page: 3,
                limit: "10",
            },
        ]);
    });

    test("Navigates correctly through a large paginated result set", async ({ page }) => {
        await page.route(
            (url) => url.pathname === "/api/movies",
            async (route) => {
                const url = new URL(route.request().url());
                const pageNumber = Number(url.searchParams.get("page"));

                await fulfillJson(route, createPageResults(pageNumber, 250));
            },
        );

        await page.goto("/explore?search=movie");

        const titles = page.locator(".explore-card .explore-movie-title");

        await expect(titles).toHaveText(
            Array.from({ length: 10 }, (_, index) => `Movie ${index + 1}`),
        );

        await expect(pageButton(page, 25)).toBeVisible();
        await expect(pageButton(page, 12)).toHaveCount(0);

        for (const pageNumber of [6, 8, 10, 12]) {
            await pageButton(page, pageNumber).click();

            await expect(titles).toHaveText(
                Array.from(
                    { length: 10 },
                    (_, index) => `Movie ${(pageNumber - 1) * 10 + index + 1}`,
                ),
            );
        }

        await expect(pageButton(page, 1)).toBeVisible();
        await expect(pageButton(page, 25)).toBeVisible();

        await expect(page.locator(".pagination-ellipsis")).toHaveCount(2);

        await pageButton(page, 25).click();

        await expect(titles).toHaveText(
            Array.from({ length: 10 }, (_, index) => `Movie ${index + 241}`),
        );

        await expect(pageButton(page, 20)).toBeVisible();
        await expect(pageButton(page, 26)).toHaveCount(0);

        await pageButton(page, 1).click();

        await expect(titles).toHaveText(
            Array.from({ length: 10 }, (_, index) => `Movie ${index + 1}`),
        );
    });

    test("Pagination remains functional on mobile devices", async ({ page }) => {
        await page.setViewportSize({
            width: 390,
            height: 844,
        });

        await page.route(
            (url) => url.pathname === "/api/movies",
            async (route) => {
                const url = new URL(route.request().url());
                const pageNumber = Number(url.searchParams.get("page"));

                await fulfillJson(route, createPageResults(pageNumber, 250));
            },
        );

        await page.goto("/explore?search=movie");

        const titles = page.locator(".explore-card .explore-movie-title");

        await expect(titles).toHaveText(
            Array.from({ length: 10 }, (_, index) => `Movie ${index + 1}`),
        );

        await expect(pageButton(page, 2)).toBeVisible();

        await pageButton(page, 2).click();

        await expect(titles).toHaveText(
            Array.from({ length: 10 }, (_, index) => `Movie ${index + 11}`),
        );

        await expect(pageButton(page, 25)).toBeVisible();

        await pageButton(page, 25).click();

        await expect(titles).toHaveText(
            Array.from({ length: 10 }, (_, index) => `Movie ${index + 241}`),
        );

        const hasHorizontalOverflow = await page.evaluate(() => {
            return document.documentElement.scrollWidth > window.innerWidth;
        });

        expect(hasHorizontalOverflow).toBe(false);

        await pageButton(page, 1).click();

        await expect(titles).toHaveText(
            Array.from({ length: 10 }, (_, index) => `Movie ${index + 1}`),
        );
    });

    test("Keeps the current movies visible while another page is loading", async ({ page }) => {
        let releasePage2;
        let page2Requests = 0;

        const pendingResponse = new Promise((resolve) => {
            releasePage2 = resolve;
        });

        await page.route(
            (url) => url.pathname === "/api/movies",
            async (route) => {
                const url = new URL(route.request().url());
                const pageNumber = Number(url.searchParams.get("page"));

                if (pageNumber === 2) {
                    page2Requests++;
                    await pendingResponse;
                }

                await fulfillJson(route, createPageResults(pageNumber, 20));
            },
        );

        await page.goto("/explore?search=movie");

        const titles = page.locator(".explore-card .explore-movie-title");

        await expect(titles).toHaveText(
            Array.from({ length: 10 }, (_, index) => `Movie ${index + 1}`),
        );

        await pageButton(page, 2).dblclick();

        try {
            await expect(titles).toHaveText(
                Array.from({ length: 10 }, (_, index) => `Movie ${index + 1}`),
            );
        } finally {
            releasePage2();
        }

        await expect(titles).toHaveText(
            Array.from({ length: 10 }, (_, index) => `Movie ${index + 11}`),
        );

        expect(page2Requests).toBe(1);
    });

    test("Resets pagination and replaces previous results when searching again", async ({
        page,
    }) => {
        await page.setViewportSize({
            width: 1280,
            height: 800,
        });

        const requests = [];

        await page.route(
            (url) => url.pathname === "/api/movies",
            async (route) => {
                const url = new URL(route.request().url());

                const query = url.searchParams.get("q");
                const pageNumber = Number(url.searchParams.get("page"));

                requests.push({ query, pageNumber });

                const results =
                    query === "dune"
                        ? duneResults
                        : createPageResults(pageNumber, 20);

                await fulfillJson(route, results);
            },
        );

        await page.goto("/explore?search=movie");

        const cards = page.locator(".explore-card");

        await expect(cards).toHaveCount(10);

        await pageButton(page, 2).click();

        await expect(cards).toHaveCount(10);

        await expect(page.getByRole("heading", { name: "Movie 11", exact: true })).toBeVisible();

        await expect(page.getByRole("heading", { name: "Movie 1", exact: true })).toHaveCount(0);

        const searchInput = page.locator(".top-nav-search input");

        await searchInput.fill("Dune");
        await searchInput.press("Enter");

        await expect(page).toHaveURL(/\/explore\?search=dune$/);

        await expect(cards).toHaveCount(1);

        await expect(page.getByRole("heading", { name: "Dune", exact: true })).toBeVisible();

        await expect(page.getByRole("heading", { name: "Movie 1" })).toHaveCount(0);

        await expect(pageButton(page, 2)).toHaveCount(0);

        expect(requests.at(-1)).toEqual({
            query: "dune",
            pageNumber: 1,
        });
    });

    test("Switches categories without mixing results or retaining pagination", async ({ page }) => {
        const searchRequests = [];
        let showingRequests = 0;

        await page.route(
            (url) => url.pathname === "/api/movies",
            async (route) => {
                const url = new URL(route.request().url());
                const pageNumber = Number(url.searchParams.get("page"));

                searchRequests.push(pageNumber);

                await fulfillJson(route, createPageResults(pageNumber, 20));
            },
        );

        await page.route(
            (url) => url.pathname === "/api/movies/now-showing",
            async (route) => {
                showingRequests++;

                await fulfillJson(route, [
                    {
                        id: 9001,
                        imdbId: "tt9990001",
                        title: "Movie Featured Film",
                        releaseYear: 2026,
                        posterUrl: null,
                        screenings: [
                            {
                                id: 77,
                                startTime: "2030-12-05T18:00:00.000Z",
                                theatreName: "Rio Oulu",
                                city: "Oulu",
                            },
                        ],
                    },
                    {
                        id: 9002,
                        imdbId: "tt9990002",
                        title: "Featured Film",
                        releaseYear: 2026,
                        posterUrl: null,
                        screenings: [],
                    },
                ]);
            },
        );

        await page.goto("/explore?search=movie");

        const cards = page.locator(".explore-card");

        await expect(cards).toHaveCount(10);

        await pageButton(page, 2).click();

        await expect(cards).toHaveCount(10);

        await expect(page.getByRole("heading", { name: "Movie 11", exact: true })).toBeVisible();

        await page.getByRole("button", { name: "Now showing" }).click();

        await expect(cards).toHaveCount(1);

        await expect(page.getByRole("heading", { name: "Movie Featured Film" })).toBeVisible();
        await expect(page.getByRole("heading", { name: "Featured Film", exact: true })).toHaveCount(0);

        await expect(cards.locator(".screening-badge")).toHaveCount(1);

        await expect(cards.locator(".screening-badge"))
            .toContainText("Oulu");

        await expect(page.getByRole("heading", { name: "Movie 1" })).toHaveCount(0);

        await expect(pageButton(page, 2)).toHaveCount(0);

        expect(showingRequests).toBe(1);

        await page.getByRole("button", { name: "All movies" }).click();

        await expect(cards).toHaveCount(10);

        await expect(page.getByRole("heading", { name: "Movie Featured Film" })).toHaveCount(0);

        await expect(pageButton(page, 2)).toBeVisible();

        await expect(page.getByRole("heading", { name: "Movie 1", exact: true })).toBeVisible();

        await expect(page.getByRole("heading", { name: "Movie 11", exact: true })).toHaveCount(0);

        expect(searchRequests.at(-1)).toBe(1);
    });

    test("Preserves special characters in movie searches", async ({ page }) => {
        let receivedParameters = null;

        await page.route(
            (url) => url.pathname === "/api/movies",
            async (route) => {
                const url = new URL(route.request().url());

                receivedParameters = {
                    query: url.searchParams.get("q"),
                    page: url.searchParams.get("page"),
                    limit: url.searchParams.get("limit"),
                };

                await fulfillJson(route, {
                    items: [],
                    total: 0,
                    page: 1,
                    limit: 10,
                });
            },
        );

        await page.goto(`/explore?search=${encodeURIComponent("Fast & Furious")}`);

        await expect(page.getByText('No movies found for "Fast & Furious".')).toBeVisible();

        expect(receivedParameters).toEqual({
            query: "Fast & Furious",
            page: "1",
            limit: "10",
        });
    });

    test("Preserves the current page and allows retrying failed page navigation", async ({
        page,
    }) => {
        const requestedPages = [];
        let page2Attempts = 0;

        await page.route(
            (url) => url.pathname === "/api/movies",
            async (route) => {
                const url = new URL(route.request().url());
                const pageNumber = Number(url.searchParams.get("page"));

                requestedPages.push(pageNumber);

                if (pageNumber === 2) {
                    page2Attempts++;

                    if (page2Attempts === 1) {
                        await fulfillJson(
                            route,
                            {
                                error: {
                                    code: "MOVIES_SERVICE_UNAVAILABLE",
                                    message: "The movies service is unavailable.",
                                },
                            },
                            503,
                        );

                        return;
                    }
                }

                await fulfillJson(route, createPageResults(pageNumber, 20));
            },
        );

        await page.goto("/explore?search=movie");

        const titles = page.locator(".explore-card .explore-movie-title");

        await expect(titles).toHaveText(
            Array.from({ length: 10 }, (_, index) => `Movie ${index + 1}`),
        );

        await pageButton(page, 2).click();

        await expect(page.getByRole("alert")).toBeVisible();

        await expect(
            page.locator(".pagination-container .btn-page.active"),
        ).toHaveText("1");

        await expect(titles).toHaveText(
            Array.from({ length: 10 }, (_, index) => `Movie ${index + 1}`),
        );

        await pageButton(page, 2).click();

        await expect(titles).toHaveText(
            Array.from({ length: 10 }, (_, index) => `Movie ${index + 11}`),
        );

        await expect(page.getByRole("alert")).toHaveCount(0);

        await expect(
            page.locator(".pagination-container .btn-page.active"),
        ).toHaveText("2");

        expect(requestedPages.filter((number) => number > 1)).toEqual([2, 2]);
    });
});
