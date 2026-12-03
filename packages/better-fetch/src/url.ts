import { parseMethodModifier } from "./method";
import type { BetterFetchOption } from "./types";

/**
 * Matches the scheme, `//` and host at the start of a URL that names its own
 * host, such as `https://example.com` in `https://example.com/users`.
 *
 * @see https://www.rfc-editor.org/rfc/rfc3986#section-3
 */
const ORIGIN_RE = /^[a-z][a-z\d+.-]*:\/\/[^/?#]+/i;

/**
 * Matches the slashes at the start of a path, such as `///` in `///users`.
 */
const LEADING_SLASHES_RE = /^\/+/;

/**
 * Removes every slash at the end, so `"a//"` becomes `"a"`. A loop rather than
 * a regex, as a pattern anchored at the end backtracks over a long run of
 * slashes.
 */
function withoutTrailingSlashes(value: string) {
	let end = value.length;
	while (end > 0 && value[end - 1] === "/") {
		end--;
	}
	return value.slice(0, end);
}

/**
 * Splits at the first occurrence of the separator, so a separator inside the
 * remainder is kept. `"a?b?c"` splits into `"a"` and `"b?c"`.
 */
function splitOnce(value: string, separator: string) {
	const index = value.indexOf(separator);
	if (index === -1) {
		return [value, undefined] as const;
	}
	return [value.slice(0, index), value.slice(index + 1)] as const;
}

const isReservedPathSegment = (value: string) =>
	value === "." || value === "..";

const encodeLiteralPathSegment = (segment: string) =>
	segment
		.split(":")
		.map((part) => encodeURIComponent(part))
		.join(":");

function resolvePathSegment(segment: string, pathParams: Map<string, string>) {
	const pathParam = pathParams.get(segment);
	if (pathParam === undefined) {
		if (segment.startsWith(":") && segment.length > 1) {
			throw new TypeError(`Missing path parameter: ${segment}`);
		}
		return encodeLiteralPathSegment(segment);
	}
	if (isReservedPathSegment(pathParam)) {
		throw new TypeError("Path parameters cannot be reserved path segments");
	}
	return encodeURIComponent(pathParam);
}

function getPathParams(path: string, params: BetterFetchOption["params"]) {
	const pathParams = new Map<string, string>();
	if (params) {
		if (Array.isArray(params)) {
			const paramPaths = path.split("/").filter((p) => p.startsWith(":"));
			for (const [index, key] of paramPaths.entries()) {
				if (index >= params.length || params[index] === undefined) {
					continue;
				}
				pathParams.set(key, String(params[index]));
			}
		} else {
			for (const [key, value] of Object.entries(params)) {
				if (value === undefined) {
					continue;
				}
				pathParams.set(`:${key}`, String(value));
			}
		}
	}
	return pathParams;
}

/**
 * Replaces `:name` segments with their encoded params.
 */
function fillPath(path: string, params: BetterFetchOption["params"]) {
	const pathParams = getPathParams(path, params);
	return path
		.split("/")
		.map((segment) => resolvePathSegment(segment, pathParams))
		.join("/");
}

function serializeQuery(
	urlQuery: string | undefined,
	query: BetterFetchOption["query"],
) {
	const queryParams = new URLSearchParams(urlQuery);
	for (const [key, value] of Object.entries(query || {})) {
		if (value == null) continue;
		let serializedValue;
		if (typeof value === "string") {
			serializedValue = value;
		} else if (Array.isArray(value)) {
			for (const val of value) {
				queryParams.append(key, val);
			}
			continue;
		} else {
			serializedValue = JSON.stringify(value);
		}
		queryParams.set(key, serializedValue);
	}
	const queryParamString = queryParams.toString();
	return queryParamString.length > 0
		? `?${queryParamString}`.replace(/\+/g, "%20")
		: "";
}

function withoutBase(input: string, baseURL: string | undefined) {
	if (!baseURL) {
		return input;
	}
	const basePath = `${withoutTrailingSlashes(baseURL)}/`;
	return input.startsWith(basePath) ? input.slice(basePath.length) : input;
}

/**
 * Appends a path and query to a base as strings, with exactly one slash at the
 * boundary. The path never decides the scheme or host. The base's own query
 * comes first, and its fragment is dropped as it belongs to the base document.
 */
function joinURL(
	base: string,
	path: string,
	urlQuery: string | undefined,
	query: BetterFetchOption["query"],
) {
	const [baseWithoutHash] = splitOnce(base, "#");
	const [basePath, baseQuery = ""] = splitOnce(baseWithoutHash, "?");
	const relativePath = path.replace(LEADING_SLASHES_RE, "");
	const search = serializeQuery(`${baseQuery}&${urlQuery ?? ""}`, query);
	const href = `${withoutTrailingSlashes(basePath)}/${relativePath}${search}`;
	return ORIGIN_RE.test(href) ? new URL(href) : href;
}

/**
 * Normalize URL
 */
export function getURL(url: string, option?: BetterFetchOption) {
	const { baseURL, params, query } = option || {
		query: {},
		params: {},
		baseURL: "",
	};
	const { path: requestPath } = parseMethodModifier(url);
	const input = requestPath === url ? url : `/${requestPath}`;

	// A URL that names its own host keeps it. Anything else is a path under
	// baseURL.
	const origin = input.match(ORIGIN_RE)?.[0];
	const relative = origin
		? input.slice(origin.length)
		: withoutBase(input, baseURL);
	const [path, urlQuery] = splitOnce(relative, "?");
	const filledPath = fillPath(path, params);
	return joinURL(origin ?? baseURL ?? "", filledPath, urlQuery, query);
}
