export interface ApiResponse<T> {
    code: number;
    message: string;
    messageKey?: string;
    messageParams?: Record<string, string | number>;
    data: T;
}
