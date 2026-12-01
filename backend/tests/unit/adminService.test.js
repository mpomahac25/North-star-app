import { beforeEach, describe, expect, jest, test } from "@jest/globals";

const mockReadDao = {
    listAdminSales: jest.fn(),
    listAdminScreenings: jest.fn(),
    listAdminTheatres: jest.fn(),
};

const mockWriteDao = {
    insertAdminTheatre: jest.fn(),
    updateAdminTheatreById: jest.fn(),
    deleteAdminTheatreById: jest.fn(),
    insertAdminRoom: jest.fn(),
    updateAdminRoomById: jest.fn(),
    deleteAdminRoomById: jest.fn(),
    insertAdminScreening: jest.fn(),
    updateAdminScreeningById: jest.fn(),
    deleteAdminScreeningById: jest.fn(),
};

const mockCatalog = {
    getMovieByImdbId: jest.fn(),
    importMovieByTitle: jest.fn(),
};

jest.unstable_mockModule("../../dao/admin/adminReadDao.js", () => mockReadDao);
jest.unstable_mockModule("../../dao/admin/adminWriteDao.js", () => mockWriteDao);
jest.unstable_mockModule("../../services/movieCatalogService.js", () => mockCatalog);

const {
    createAdminRoom,
    createAdminScreening,
    createAdminTheatre,
    deleteAdminRoom,
    deleteAdminScreening,
    deleteAdminTheatre,
    getAdminSales,
    getAdminScreenings,
    getAdminTheatres,
    importAdminMovie,
    updateAdminRoom,
    updateAdminScreening,
    updateAdminTheatre,
} = await import("../../services/adminService.js");

function futureIsoDate(daysAhead = 14) {
    const date = new Date(Date.now() + daysAhead * 24 * 60 * 60 * 1000);
    return date.toISOString().slice(0, 10);
}

describe("adminService unit tests", () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    test("getAdminSales, getAdminScreenings, and getAdminTheatres delegate to DAO", async () => {
        mockReadDao.listAdminSales.mockResolvedValue([{ id: 1, seatsSold: 5, revenue: 65 }]);
        mockReadDao.listAdminScreenings.mockResolvedValue([{ id: 1, city: "Oulu" }]);
        mockReadDao.listAdminTheatres.mockResolvedValue([{ id: 1, name: "Rio", rooms: [] }]);

        await expect(getAdminSales()).resolves.toEqual([{ id: 1, seatsSold: 5, revenue: 65 }]);
        await expect(getAdminScreenings()).resolves.toEqual([{ id: 1, city: "Oulu" }]);
        await expect(getAdminTheatres()).resolves.toEqual([{ id: 1, name: "Rio", rooms: [] }]);
    });

    test("theatre and room CRUD validate payloads and delegate to DAO", async () => {
        mockWriteDao.insertAdminTheatre.mockResolvedValue({
            theatre: {
                id: 3,
                name: "Rio Helsinki",
                city: "Helsinki",
                address: "Mannerheimintie 1",
                timezone: "Europe/Helsinki",
                rooms: [],
            },
        });

        await expect(
            createAdminTheatre({
                name: "  Rio Helsinki ",
                city: " Helsinki ",
                address: " Mannerheimintie 1 ",
            }),
        ).resolves.toMatchObject({ id: 3, city: "Helsinki" });

        await expect(
            createAdminTheatre({ name: "", city: "Oulu", address: "Street 1" }),
        ).rejects.toMatchObject({ status: 400, code: "INVALID_THEATRE_NAME" });

        mockWriteDao.updateAdminTheatreById.mockResolvedValue({
            theatre: { id: 3, name: "Rio Updated", city: "Helsinki", address: "New 2", rooms: [] },
        });
        await expect(
            updateAdminTheatre(3, { name: "Rio Updated", city: "Helsinki", address: "New 2" }),
        ).resolves.toMatchObject({ name: "Rio Updated" });

        mockWriteDao.deleteAdminTheatreById.mockResolvedValue({
            error: "THEATRE_HAS_SCREENINGS",
        });
        await expect(deleteAdminTheatre(3)).rejects.toMatchObject({
            status: 409,
            code: "THEATRE_HAS_SCREENINGS",
        });

        mockWriteDao.insertAdminRoom.mockResolvedValue({
            room: { id: 9, theatreId: 3, name: "IMAX Hall", capacity: 250 },
        });
        await expect(
            createAdminRoom(3, { name: " IMAX Hall ", capacity: "250" }),
        ).resolves.toEqual({ id: 9, theatreId: 3, name: "IMAX Hall", capacity: 250 });

        await expect(
            createAdminRoom(3, { name: "Room X", capacity: 0 }),
        ).rejects.toMatchObject({ status: 400, code: "INVALID_ROOM_CAPACITY" });

        mockWriteDao.updateAdminRoomById.mockResolvedValue({
            error: "ROOM_CAPACITY_EXCEEDED",
        });
        await expect(
            updateAdminRoom(9, { name: "IMAX Hall", capacity: 50 }),
        ).rejects.toMatchObject({ status: 409, code: "ROOM_CAPACITY_EXCEEDED" });

        mockWriteDao.deleteAdminRoomById.mockResolvedValue({ deleted: true, id: 9 });
        await expect(deleteAdminRoom(9)).resolves.toEqual({ deleted: true, id: 9 });
    });

    test("createAdminScreening validates numeric IDs and delegates premiere pricing to DAO", async () => {
        const date = futureIsoDate(10);

        const created = {
            id: 12,
            movieId: 3,
            roomId: 9,
            theatreName: "Rio Helsinki",
            city: "Helsinki",
            roomName: "IMAX Hall",
            ticketPrice: 14.95,
            isFirstScreening: true,
        };

        mockWriteDao.insertAdminScreening.mockResolvedValue({
            screening: created,
        });

        const result = await createAdminScreening({
            movieId: "3",
            roomId: "9",
            date,
            startTime: "18:30",
        });

        expect(mockWriteDao.insertAdminScreening).toHaveBeenCalledWith({
            movieId: 3,
            roomId: 9,
            date,
            startTime: "18:30",
        });

        expect(result).toEqual(created);
    });

    test("createAdminScreening ignores client-supplied premiere or price overrides", async () => {
        const date = futureIsoDate(15);

        mockWriteDao.insertAdminScreening.mockResolvedValue({
            screening: {
                id: 15,
                roomId: 4,
                ticketPrice: 13.0,
                isFirstScreening: false,
            },
        });

        await createAdminScreening({
            movieId: 7,
            roomId: 4,
            date,
            startTime: "20:00",
            isFirstScreening: true,
            ticketPrice: 1.0,
        });

        expect(mockWriteDao.insertAdminScreening).toHaveBeenCalledWith({
            movieId: 7,
            roomId: 4,
            date,
            startTime: "20:00",
        });
    });

    const validScreeningPayload = () => ({
        movieId: 1,
        roomId: 1,
        date: futureIsoDate(),
        startTime: "18:00",
    });

    test.each([
        // Invalid movie IDs
        [
            { ...validScreeningPayload(), movieId: 0 },
            "INVALID_MOVIE_ID",
        ],
        [
            { ...validScreeningPayload(), movieId: -4 },
            "INVALID_MOVIE_ID",
        ],
        [
            { ...validScreeningPayload(), movieId: 1.5 },
            "INVALID_MOVIE_ID",
        ],

        // Invalid room IDs
        [
            { ...validScreeningPayload(), roomId: undefined },
            "INVALID_ROOM_ID",
        ],
        [
            { ...validScreeningPayload(), roomId: null },
            "INVALID_ROOM_ID",
        ],
        [
            { ...validScreeningPayload(), roomId: 0 },
            "INVALID_ROOM_ID",
        ],
        [
            { ...validScreeningPayload(), roomId: -1 },
            "INVALID_ROOM_ID",
        ],
        [
            { ...validScreeningPayload(), roomId: 1.5 },
            "INVALID_ROOM_ID",
        ],
        [
            { ...validScreeningPayload(), roomId: "invalid" },
            "INVALID_ROOM_ID",
        ],

        // Invalid dates
        [
            { ...validScreeningPayload(), date: "16-11-2026" },
            "INVALID_DATE",
        ],
        [
            { ...validScreeningPayload(), date: "2026-02-30" },
            "INVALID_DATE",
        ],

        // Invalid start times
        [
            { ...validScreeningPayload(), startTime: "24:00" },
            "INVALID_START_TIME",
        ],
        [
            { ...validScreeningPayload(), startTime: "18:60" },
            "INVALID_START_TIME",
        ],
    ])("createAdminScreening rejects invalid payload with %s", async (payload, expectedCode) => {
        await expect(createAdminScreening(payload)).rejects.toMatchObject({
            name: "AdminServiceError",
            status: 400,
            code: expectedCode,
        });

        expect(mockWriteDao.insertAdminScreening).not.toHaveBeenCalled();
    });

    test.each([
        ["MOVIE_NOT_FOUND", 404],
        ["ROOM_NOT_FOUND", 404],
        ["SCREENING_OVERLAP", 409],
        ["ROOM_CAPACITY_EXCEEDED", 409],
        ["PREMIERE_PRICE_LOCKED", 409],
        ["OWNER_SEAT_UNAVAILABLE", 503],
        ["UNEXPECTED_DB_FLAG", 500],
    ])("createAdminScreening maps DAO error %s to HTTP %i", async (daoError, expectedStatus) => {
        mockWriteDao.insertAdminScreening.mockResolvedValue({ error: daoError });

        await expect(
            createAdminScreening({
                movieId: 1,
                roomId: 1,
                date: futureIsoDate(),
                startTime: "19:00",
            }),
        ).rejects.toMatchObject({
            status: expectedStatus,
            code: daoError === "UNEXPECTED_DB_FLAG" ? "ADMIN_ERROR" : daoError,
        });
    });

    test("updateAdminScreening maps SCREENING_NOT_FOUND, ROOM_CAPACITY_EXCEEDED, and returns updated record on success", async () => {
        const payload = {
            movieId: 2,
            roomId: 3,
            date: futureIsoDate(20),
            startTime: "17:15",
        };

        mockWriteDao.updateAdminScreeningById.mockResolvedValueOnce({
            error: "SCREENING_NOT_FOUND",
        });
        await expect(updateAdminScreening(999, payload)).rejects.toMatchObject({
            status: 404,
            code: "SCREENING_NOT_FOUND",
        });

        mockWriteDao.updateAdminScreeningById.mockResolvedValueOnce({
            error: "ROOM_CAPACITY_EXCEEDED",
        });
        await expect(updateAdminScreening(5, payload)).rejects.toMatchObject({
            status: 409,
            code: "ROOM_CAPACITY_EXCEEDED",
        });

        const updated = { id: 5, ...payload, ticketPrice: 13.0 };
        mockWriteDao.updateAdminScreeningById.mockResolvedValueOnce({ screening: updated });
        await expect(updateAdminScreening(5, payload)).resolves.toEqual(updated);
    });

    test("updateAdminScreening rejects changes that would reprice reserved screenings", async () => {
        const payload = {
            movieId: 1,
            roomId: 1,
            date: futureIsoDate(20),
            startTime: "18:00",
        };

        mockWriteDao.updateAdminScreeningById.mockResolvedValue({
            error: "PREMIERE_PRICE_LOCKED",
        });

        await expect(
            updateAdminScreening(5, payload),
        ).rejects.toMatchObject({
            name: "AdminServiceError",
            status: 409,
            code: "PREMIERE_PRICE_LOCKED",
        });
    });

    test("deleteAdminScreening maps SCREENING_HAS_SALES to 409 and returns deleted object on success", async () => {
        mockWriteDao.deleteAdminScreeningById.mockResolvedValueOnce({
            error: "SCREENING_HAS_SALES",
        });
        await expect(deleteAdminScreening(8)).rejects.toMatchObject({
            status: 409,
            code: "SCREENING_HAS_SALES",
        });

        mockWriteDao.deleteAdminScreeningById.mockResolvedValueOnce({ deleted: true, id: 8 });
        await expect(deleteAdminScreening(8)).resolves.toEqual({ deleted: true, id: 8 });
    });

    test("deleteAdminScreening rejects deletion that would reprice reserved screenings", async () => {
        mockWriteDao.deleteAdminScreeningById.mockResolvedValue({
            error: "PREMIERE_PRICE_LOCKED",
        });

        await expect(
            deleteAdminScreening(5),
        ).rejects.toMatchObject({
            name: "AdminServiceError",
            status: 409,
            code: "PREMIERE_PRICE_LOCKED",
        });
    });

    test("importAdminMovie validates IMDb ID, title, and release year", async () => {
        await expect(importAdminMovie({ imdbId: "12345" })).rejects.toMatchObject({
            status: 400,
            code: "INVALID_IMDB_ID",
        });

        await expect(importAdminMovie({ title: "   " })).rejects.toMatchObject({
            status: 400,
            code: "INVALID_TITLE",
        });

        await expect(importAdminMovie({ title: "x".repeat(101) })).rejects.toMatchObject({
            status: 400,
            code: "INVALID_TITLE",
        });

        await expect(importAdminMovie({ title: "Dune", year: "24" })).rejects.toMatchObject({
            status: 400,
            code: "INVALID_RELEASE_YEAR",
        });

        mockCatalog.getMovieByImdbId.mockResolvedValue({ id: 10, imdbId: "tt0133093" });
        await expect(importAdminMovie({ imdbId: " tt0133093 " })).resolves.toEqual({
            id: 10,
            imdbId: "tt0133093",
        });
        expect(mockCatalog.getMovieByImdbId).toHaveBeenCalledWith("tt0133093");

        mockCatalog.importMovieByTitle.mockResolvedValue({ id: 11, title: "Alien" });
        await expect(importAdminMovie({ title: " Alien ", year: 1979 })).resolves.toEqual({
            id: 11,
            title: "Alien",
        });
        expect(mockCatalog.importMovieByTitle).toHaveBeenCalledWith("Alien", "1979");
    });
});
