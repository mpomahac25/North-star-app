import {
    calculateTicketPrices
} from "../../services/pricingRules.js";

const SEATS = [
    { row: 3, number: 25 },
    { row: 3, number: 26 },
    { row: 3, number: 27 }
];

describe("Ticket pricing rules", () => {
    test("calculates standard ticket prices", () => {
        const result = calculateTicketPrices({
            unitPriceCents: 1300,
            seats: SEATS
        });

        expect(result.amountCents).toBe(3900);

        expect(
            result.tickets.map(ticket => ticket.priceCents)
        ).toEqual([1300, 1300, 1300]);
    });

    test("applies the child discount", () => {
        const result = calculateTicketPrices({
            unitPriceCents: 1300,
            seats: [
                {
                    row: 3,
                    number: 25,
                    ticketType: "child"
                }
            ]
        });

        expect(result.tickets[0]).toMatchObject({
            ticketType: "child",
            discountType: "child",
            priceCents: 650
        });
    });

    test("uses the existing premiere price without another markup", () => {
        const result = calculateTicketPrices({
            unitPriceCents: 1495,
            seats: [
                { row: 3, number: 25 },
                {
                    row: 3,
                    number: 26,
                    ticketType: "child"
                }
            ]
        });

        expect(result.amountCents).toBe(2243);

        expect(
            result.tickets.map(ticket => ticket.priceCents)
        ).toEqual([1495, 748]);
    });

    test("applies loyalty to every tenth ticket", () => {
        const result = calculateTicketPrices({
            unitPriceCents: 1300,
            isRegistered: true,
            previousPaidTicketCount: 9,
            seats: SEATS
        });

        expect(
            result.tickets.map(ticket => ticket.discountType)
        ).toEqual(["loyalty", null, null]);

        expect(result.amountCents).toBe(3250);
    });

    test("does not apply loyalty discounts to guests", () => {
        const result = calculateTicketPrices({
            unitPriceCents: 1300,
            isRegistered: false,
            previousPaidTicketCount: 9,
            seats: SEATS
        });

        expect(
            result.tickets.every(ticket => ticket.discountType === null)
        ).toBe(true);

        expect(result.amountCents).toBe(3900);
    });

    test("does not combine child and loyalty discounts", () => {
        const result = calculateTicketPrices({
            unitPriceCents: 1300,
            isRegistered: true,
            previousPaidTicketCount: 9,
            seats: [
                {
                    row: 3,
                    number: 25,
                    ticketType: "child"
                },
                {
                    row: 3,
                    number: 26,
                    ticketType: "adult"
                }
            ]
        });

        expect(result.tickets[0]).toMatchObject({
            discountType: "child",
            priceCents: 650
        });

        expect(result.tickets[1]).toMatchObject({
            discountType: null,
            priceCents: 1300
        });

        expect(result.amountCents).toBe(1950);
    });

    test("handles multiple loyalty milestones in one order", () => {
        const seats = Array.from(
            { length: 12 },
            (_, index) => ({
                row: 1 + Math.floor(index / 10),
                number: index < 10 ? index + 1 : index + 2
            })
        );

        const result = calculateTicketPrices({
            unitPriceCents: 1300,
            isRegistered: true,
            previousPaidTicketCount: 9,
            seats
        });

        const discounted = result.tickets.filter(
            ticket => ticket.discountType === "loyalty"
        );

        expect(discounted).toHaveLength(2);
        expect(result.amountCents).toBe(14300);
    });

    test("rejects invalid ticket types", () => {
        expect(() => calculateTicketPrices({
            unitPriceCents: 1300,
            seats: [
                {
                    row: 3,
                    number: 25,
                    ticketType: "student"
                }
            ]
        })).toThrow();
    });

    test("rejects invalid purchase history", () => {
        expect(() => calculateTicketPrices({
            unitPriceCents: 1300,
            previousPaidTicketCount: -1,
            seats: SEATS
        })).toThrow();
    });
});