/** NTU student ID, e.g. b13705017: letter, 2-digit entry year, department code, serial. */
export const STUDENT_ID_RE = /^[a-z][0-9]{2}[0-9a-z][0-9]{5}$/;

/** The NTU mailbox that belongs to a student ID. */
export const ntuEmail = (studentId: string) => `${studentId.toLowerCase()}@ntu.edu.tw`;

/** Fundraiser tags: at most MAX_TAGS per fundraiser, each at most TAG_MAX_LENGTH characters. */
export const MAX_TAGS = 10;
export const TAG_MAX_LENGTH = 20;

/** Separators between tags in a search or the tag input: ASCII and full-width commas, and 、. */
export const TAG_SEPARATOR_RE = /[,，、]/;

/** The stored form of a tag: trimmed, without leading '#', inner whitespace collapsed, Latin letters lower-cased. */
export const normalizeTag = (tag: string) => tag.trim().replace(/^#+/, "").trim().replace(/\s+/g, " ").toLowerCase();

/** Splits "社團, #Music、音樂" into distinct normalized tags, dropping empty ones. */
export const splitTags = (text: string) => [...new Set(text.split(TAG_SEPARATOR_RE).map(normalizeTag).filter(Boolean))];

/** An image stored by POST /api/uploads (or the seed pool); external image URLs are not accepted. */
export const IMAGE_URL_RE = /^\/api\/images\/[\w-]{1,64}$/;
