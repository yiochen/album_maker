const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

/** Postgres answers with an error to anything else in a column of this type. */
export const isUuid = (value: unknown): value is string => typeof value === 'string' && UUID.test(value)
