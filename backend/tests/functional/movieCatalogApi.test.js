import { afterEach, describe, expect, jest, test } from "@jest/globals";
import request from "supertest";

const movieCatalogMocks = {
    getComingSoonMovies: jest.fn(),
    getMovie: jest.fn(),
    getMovieByImdbId: jest.fn(),
    getMovieList: jest.fn(),
    getNowShowingMovies: jest.fn(),
    getUpcomingMovieScreenings: jest.fn(),
    importMovieByTitle: jest.fn(),
    getStoredMovieByImdbId: jest.fn(),
    getTheatres: jest.fn(),
};

const poolMock = { query: jest.fn() };

class MockMovieCatalogError extends Error {
  constructor(message, status = 500) {
    super(message);
    this.name = "MovieCatalogError";
    this.status = status;
  }
}

jest.unstable_mockModule("../../services/movieCatalogService.js", () => ({
  ...movieCatalogMocks,
  MovieCatalogError: MockMovieCatalogError,
}));
jest.unstable_mockModule("../../db/pool.js", () => ({ pool: poolMock }));

const { default: app } = await import("../../app.js");

describe("Movie catalog API routes", () => {
  afterEach(() => {
    movieCatalogMocks.getComingSoonMovies.mockReset();
    movieCatalogMocks.getMovie.mockReset();
    movieCatalogMocks.getMovieList.mockReset();
    movieCatalogMocks.importMovieByTitle.mockReset();
    poolMock.query.mockReset();
    movieCatalogMocks.getMovieByImdbId.mockReset();
    movieCatalogMocks.getUpcomingMovieScreenings.mockReset();
    movieCatalogMocks.getNowShowingMovies.mockReset();
    movieCatalogMocks.getStoredMovieByImdbId.mockReset();
    movieCatalogMocks.getTheatres.mockReset();
  });

    test("rejects movie imports through the legacy public endpoint", async () => {
        const response = await request(app)
            .post("/api/movies/import")
            .send({ title: "Drive", year: "2011" });

        expect(response.status).toBe(404);
        expect(response.body.error.code).toBe("ROUTE_NOT_FOUND");

        expect(movieCatalogMocks.importMovieByTitle).not.toHaveBeenCalled();
        expect(movieCatalogMocks.getMovieByImdbId).not.toHaveBeenCalled();
    });

  test("lists movies from the catalog using validated pagination and filters", async () => {
    movieCatalogMocks.getMovieList.mockResolvedValueOnce({
      items: [{ id: 1, title: "Drive", releaseYear: 2011 }],
      total: 1,
    });

    const response = await request(app)
      .get("/api/movies")
      .query({ q: "Drive", year: 2011, page: 2, limit: 5 });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      items: [{ id: 1, title: "Drive", releaseYear: 2011 }],
      total: 1,
      page: 2,
      limit: 5,
    });
    expect(movieCatalogMocks.getMovieList).toHaveBeenCalledWith({
      query: "Drive",
      releaseYear: 2011,
      limit: 5,
      offset: 5,
    });
  });

    test("returns empty local search results without importing movies", async () => {
        movieCatalogMocks.getMovieList.mockResolvedValueOnce({
            items: [],
            total: 0,
        });

        const response = await request(app)
            .get("/api/movies")
            .query({ q: "Nonexistent Movie" });

        expect(response.status).toBe(200);
        expect(response.body).toEqual({
            items: [],
            total: 0,
            page: 1,
            limit: 20,
        });

        expect(movieCatalogMocks.getMovieList).toHaveBeenCalledWith({
            query: "Nonexistent Movie",
            releaseYear: undefined,
            limit: 20,
            offset: 0,
        });

        expect(movieCatalogMocks.getMovieByImdbId).not.toHaveBeenCalled();
        expect(movieCatalogMocks.importMovieByTitle).not.toHaveBeenCalled();
    });

    test("does not expose the legacy public OMDb search endpoint", async () => {
        const response = await request(app)
            .get("/api/movies/search")
            .query({ q: "Drive" });

        expect(response.status).toBe(400);
        expect(response.body.error.code).toBe("INVALID_MOVIE_ID");

        expect(movieCatalogMocks.getStoredMovieByImdbId).not.toHaveBeenCalled();
        expect(movieCatalogMocks.getMovieByImdbId).not.toHaveBeenCalled();
        expect(movieCatalogMocks.importMovieByTitle).not.toHaveBeenCalled();
    });

  test.each([
    ["zero page", { page: 0 }, "INVALID_PAGE"],
    ["negative page", { page: -1 }, "INVALID_PAGE"],
    ["fractional page", { page: 1.5 }, "INVALID_PAGE"],
    ["zero limit", { limit: 0 }, "INVALID_LIMIT"],
    ["limit above maximum", { limit: 101 }, "INVALID_LIMIT"],
    ["year below minimum", { year: 1887 }, "INVALID_RELEASE_YEAR"],
    ["year above maximum", { year: 2101 }, "INVALID_RELEASE_YEAR"],
    ["non-numeric year", { year: "unknown" }, "INVALID_RELEASE_YEAR"],
    ["query exceeding 100 characters", { q: "A".repeat(101) }, "INVALID_QUERY"],
  ])("rejects %s in movie catalog requests", async (scenario, query, errorCode) => {
    const response = await request(app)
        .get("/api/movies")
        .query(query);

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe(errorCode);
    expect(movieCatalogMocks.getMovieList).not.toHaveBeenCalled();
  });

  test("returns 500 when the movie catalog cannot be retrieved", async () => {
    movieCatalogMocks.getMovieList.mockRejectedValueOnce(
        new Error("Database unavailable"),
    );

    const response = await request(app).get("/api/movies");

    expect(response.status).toBe(500);
    expect(response.body.error).toEqual({
        code: "MOVIE_CATALOG_READ_FAILED",
        message: "Could not load movies from the database.",
    });
  });

    test("returns a movie from PostgreSQL using its numerical ID", async () => {
        const movie = {
            id: 42,
            imdbId: "tt0780504",
            title: "Drive",
            releaseYear: 2011,
            genres: ["Action", "Drama"],
            directors: ["Nicolas Winding Refn"],
        };

        movieCatalogMocks.getMovie.mockResolvedValueOnce(movie);

        const response = await request(app).get("/api/movies/42");

        expect(response.status).toBe(200);
        expect(response.body).toEqual(movie);
        expect(movieCatalogMocks.getMovie).toHaveBeenCalledWith(42);
        expect(movieCatalogMocks.getStoredMovieByImdbId).not.toHaveBeenCalled();
    });

  test("returns 404 when a numerical movie ID does not exist", async () => {
    movieCatalogMocks.getMovie.mockResolvedValueOnce(null);

    const response = await request(app).get("/api/movies/999");

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe("MOVIE_NOT_FOUND");
    expect(movieCatalogMocks.getMovie).toHaveBeenCalledWith(999);
  });

  test("returns 500 when movie details cannot be retrieved from the database", async () => {
    movieCatalogMocks.getMovie.mockRejectedValueOnce(
        new Error("Database unavailable"),
    );

    const response = await request(app).get("/api/movies/42");

    expect(response.status).toBe(500);
    expect(response.body.error).toEqual({
        code: "MOVIE_CATALOG_READ_FAILED",
        message: "Could not load movie from the database.",
    });
  });

  test("serves Coming Soon movies for the requested year", async () => {
    const movies = [
      {
        imdbId: "tt0780504",
        title: "Drive",
        year: 2011,
        poster: "https://example.test/drive.jpg",
      },
    ];
    movieCatalogMocks.getComingSoonMovies.mockResolvedValueOnce(movies);

    const response = await request(app)
      .get("/api/movies/coming-soon")
      .query({ year: 2011 });

    expect(response.status).toBe(200);
    expect(response.body).toEqual(movies);
    expect(movieCatalogMocks.getComingSoonMovies).toHaveBeenCalledWith(2011);
  });

  test("returns now-showing movies with their upcoming screenings", async () => {
    const movies = [
        {
            id: 42,
            imdbId: "tt0780504",
            title: "Drive",
            releaseYear: 2011,
            posterUrl: "https://example.test/drive.jpg",
            screenings: [
                {
                    id: 1,
                    startTime: "2026-12-01T18:00:00.000Z",
                    theatreName: "Rio Oulu",
                    city: "Oulu",
                },
                {
                    id: 2,
                    startTime: "2026-12-02T19:00:00.000Z",
                    theatreName: "Rio Tampere",
                    city: "Tampere",
                },
            ],
        },
    ];

    movieCatalogMocks.getNowShowingMovies.mockResolvedValueOnce(movies);

    const response = await request(app).get("/api/movies/now-showing");

    expect(response.status).toBe(200);
    expect(response.body).toEqual(movies);
    expect(movieCatalogMocks.getNowShowingMovies).toHaveBeenCalledTimes(1);
  });

  test("returns 500 when now-showing movies cannot be retrieved", async () => {
    movieCatalogMocks.getNowShowingMovies.mockRejectedValueOnce(
        new Error("Database unavailable"),
    );

    const response = await request(app).get("/api/movies/now-showing");

    expect(response.status).toBe(500);
    expect(response.body.error).toEqual({
        code: "MOVIE_CATALOG_READ_FAILED",
        message: "Could not load currently showing movies.",
    });
  });

  test("returns an empty array when a movie has no upcoming screenings", async () => {
    movieCatalogMocks.getMovie.mockResolvedValueOnce({
        id: 42,
        title: "Drive",
    });

    movieCatalogMocks.getUpcomingMovieScreenings.mockResolvedValueOnce([]);

    const response = await request(app).get("/api/movies/42/screenings");

    expect(response.status).toBe(200);
    expect(response.body).toEqual([]);

    expect(movieCatalogMocks.getUpcomingMovieScreenings)
        .toHaveBeenCalledWith(42);
  });

  test("returns 500 when upcoming screenings cannot be retrieved", async () => {
    movieCatalogMocks.getMovie.mockResolvedValueOnce({
        id: 42,
        title: "Drive",
    });

    movieCatalogMocks.getUpcomingMovieScreenings.mockRejectedValueOnce(
        new Error("Database unavailable"),
    );

    const response = await request(app).get("/api/movies/42/screenings");

    expect(response.status).toBe(500);
    expect(response.body.error).toEqual({
        code: "MOVIE_SCREENINGS_READ_FAILED",
        message: "Could not load movie screenings.",
    });
  });

  test("returns 200 when the database is ready", async () => {
    poolMock.query.mockResolvedValueOnce({
        rows: [{ "?column?": 1 }],
    });

    const response = await request(app).get("/api/ready");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
        status: "ready",
        service: "backend",
        database: "ready",
    });

    expect(poolMock.query).toHaveBeenCalledWith("SELECT 1");
  });

  test("returns 503 when the PostgreSQL readiness query fails", async () => {
    poolMock.query.mockRejectedValueOnce(new Error("database unavailable"));

    const response = await request(app).get("/api/ready");

    expect(response.status).toBe(503);
    expect(response.body.database).toBe("unavailable");
  });

    test("retrieves a stored movie using its IMDb ID", async () => {
        const movie = {
            id: 42,
            imdbId: "tt0780504",
            title: "Drive",
            releaseYear: 2011,
        };

        movieCatalogMocks.getStoredMovieByImdbId.mockResolvedValueOnce(movie);

        const response = await request(app).get("/api/movies/tt0780504");

        expect(response.status).toBe(200);
        expect(response.body).toEqual(movie);

        expect(movieCatalogMocks.getStoredMovieByImdbId)
            .toHaveBeenCalledWith("tt0780504");

        expect(movieCatalogMocks.getMovieByImdbId).not.toHaveBeenCalled();
        expect(movieCatalogMocks.importMovieByTitle).not.toHaveBeenCalled();
        expect(movieCatalogMocks.getMovie).not.toHaveBeenCalled();
    });

    test("rejects invalid movie identifiers", async () => {
        const invalidNumericId = await request(app).get("/api/movies/0");
        const invalidImdbId = await request(app).get("/api/movies/ttinvalid");
        const invalidTextId = await request(app).get("/api/movies/invalid");

        expect(invalidNumericId.status).toBe(400);
        expect(invalidImdbId.status).toBe(400);
        expect(invalidTextId.status).toBe(400);

        expect(movieCatalogMocks.getMovie).not.toHaveBeenCalled();
        expect(movieCatalogMocks.getStoredMovieByImdbId).not.toHaveBeenCalled();
        expect(movieCatalogMocks.getMovieByImdbId).not.toHaveBeenCalled();
    });

    test("returns 404 without importing an IMDb movie missing from PostgreSQL", async () => {
        movieCatalogMocks.getStoredMovieByImdbId.mockResolvedValueOnce(null);

        const response = await request(app).get("/api/movies/tt9999999");

        expect(response.status).toBe(404);
        expect(response.body.error).toEqual({
            code: "MOVIE_NOT_FOUND",
            message: "Movie was not found.",
        });

        expect(movieCatalogMocks.getStoredMovieByImdbId)
            .toHaveBeenCalledWith("tt9999999");

        expect(movieCatalogMocks.getMovieByImdbId).not.toHaveBeenCalled();
        expect(movieCatalogMocks.importMovieByTitle).not.toHaveBeenCalled();
    });

  test("returns upcoming screenings for an existing movie", async () => {
    const movie = {
        id: 42,
        title: "Drive",
    };

    const screenings = [
        {
            id: 1,
            startTime: "2026-12-01T18:00:00.000Z",
            endTime: "2026-12-01T19:40:00.000Z",
            theatreName: "Rio Oulu",
            city: "Oulu",
            roomName: "Room 1",
        },
        {
            id: 2,
            startTime: "2026-12-02T19:00:00.000Z",
            endTime: "2026-12-02T20:40:00.000Z",
            theatreName: "Rio Tampere",
            city: "Tampere",
            roomName: "Room 2",
        },
    ];

    movieCatalogMocks.getMovie.mockResolvedValueOnce(movie);
    movieCatalogMocks.getUpcomingMovieScreenings.mockResolvedValueOnce(screenings);

    const response = await request(app).get("/api/movies/42/screenings");

    expect(response.status).toBe(200);
    expect(response.body).toEqual(screenings);
    expect(movieCatalogMocks.getMovie).toHaveBeenCalledWith(42);
    expect(movieCatalogMocks.getUpcomingMovieScreenings).toHaveBeenCalledWith(42);
  });

  test("returns 404 for screenings of a nonexistent movie", async () => {
    movieCatalogMocks.getMovie.mockResolvedValueOnce(null);

    const response = await request(app).get("/api/movies/999/screenings");

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe("MOVIE_NOT_FOUND");
    expect(movieCatalogMocks.getUpcomingMovieScreenings).not.toHaveBeenCalled();
  });

  test("rejects invalid movie IDs when requesting screenings", async () => {
    const response = await request(app).get("/api/movies/invalid/screenings");

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("INVALID_MOVIE_ID");
    expect(movieCatalogMocks.getMovie).not.toHaveBeenCalled();
    expect(movieCatalogMocks.getUpcomingMovieScreenings).not.toHaveBeenCalled();
  });

  test("returns theatres from the database", async () => {
    const theatres = [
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
    ];
    movieCatalogMocks.getTheatres.mockResolvedValueOnce(theatres);

    const response = await request(app).get("/api/theatres");

    expect(response.status).toBe(200);
    expect(response.body).toEqual(theatres);
    expect(movieCatalogMocks.getTheatres).toHaveBeenCalledTimes(1);
  });

  test("returns 500 when theatres cannot be retrieved", async () => {
    movieCatalogMocks.getTheatres.mockRejectedValueOnce(
      new Error("Database unavailable"),
    );

    const response = await request(app).get("/api/theatres");

    expect(response.status).toBe(500);
    expect(response.body.error).toEqual({
      code: "THEATRES_READ_FAILED",
      message: "Could not load theatres from the database.",
    });
  });
});
