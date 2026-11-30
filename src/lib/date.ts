export const toUtcDate = (date: string): Date => new Date(`${date}T00:00:00.000Z`);
