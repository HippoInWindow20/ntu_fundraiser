/** NTU student ID, e.g. b13705017: letter, 2-digit entry year, department code, serial. */
export const STUDENT_ID_RE = /^[a-z][0-9]{2}[0-9a-z][0-9]{5}$/;

/** The NTU mailbox that belongs to a student ID. */
export const ntuEmail = (studentId: string) => `${studentId.toLowerCase()}@ntu.edu.tw`;
