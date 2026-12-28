const codes = new Set(["UNKNOWN_PROPERTY", "AMBIGUOUS_PROPERTY", "INVALID_PROPERTY_VALUE"]);
const decimal = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/u;

export function isPropertyCode(code) {
  return codes.has(code);
}

export class PropertyQueryError extends Error {
  constructor(code) {
    if (!isPropertyCode(code)) throw Error("invalid-property-code");
    super(code);
  }
}

export function validAutoProperty(input) {
  return (
    input !== null &&
    typeof input === "object" &&
    Object.getPrototypeOf(input) === Object.prototype &&
    Reflect.ownKeys(input).length === 3 &&
    ["key", "type", "value"].every((key) => {
      const field = Object.getOwnPropertyDescriptor(input, key);
      return field?.enumerable && Object.hasOwn(field, "value");
    }) &&
    input.type === "auto" &&
    typeof input.key === "string" &&
    /^[A-Za-z_][\w-]{0,63}$/u.test(input.key) &&
    typeof input.value === "string" &&
    input.value.length > 0 &&
    input.value.length <= 256 &&
    !/\p{Cc}/u.test(input.value)
  );
}

function validDate(raw) {
  return (
    /^\d{4}-\d{2}-\d{2}$/u.test(raw) &&
    !Number.isNaN(Date.parse(raw)) &&
    new Date(raw).toISOString().slice(0, 10) === raw
  );
}

function parseValue(type, raw) {
  if (type === "string") return raw;
  if (type === "number" && decimal.test(raw)) {
    const number = Number(raw);
    if (Number.isFinite(number) && (!Number.isInteger(number) || Number.isSafeInteger(number)))
      return number;
  }
  if (type === "boolean" && (raw === "true" || raw === "false")) return raw === "true";
  if (type === "null" && raw === "null") return null;
  if (type === "date" && validDate(raw)) return raw;
  throw new PropertyQueryError("INVALID_PROPERTY_VALUE");
}

// Domain errors can be withheld until an existing authority guard finishes its
// second verification. All infrastructure and integrity errors still throw.
export function propertyOutcome(work, automatic) {
  try {
    return work();
  } catch (error) {
    if (automatic && error instanceof PropertyQueryError && isPropertyCode(error.message))
      return error;
    throw error;
  }
}

// A user-level filter error is disclosed only if both existing verifier calls
// succeed. Unexpected failure retires the owned reader just as before.
export function guardedPropertyQuery(work, verify, close, automatic = false) {
  let result;
  try {
    verify();
    result = propertyOutcome(work, automatic);
    verify();
  } catch (error) {
    close();
    throw error;
  }
  if (result instanceof PropertyQueryError) throw result;
  return result;
}

// The index retains scalar date tags, but list members retain only JSON atoms.
export function inferPropertyType(key, properties) {
  let shape, atom;
  for (const property of properties) {
    if (property.key !== key) continue;
    const { type, value } = property;
    if (shape !== undefined && shape !== type) throw new PropertyQueryError("AMBIGUOUS_PROPERTY");
    shape = type;
    if (type !== "list") {
      atom = type;
      continue;
    }
    for (const item of value) {
      const observed = item === null ? "null" : typeof item;
      if (atom !== undefined && atom !== observed)
        throw new PropertyQueryError("AMBIGUOUS_PROPERTY");
      atom = observed;
    }
  }
  if (atom === undefined) throw new PropertyQueryError("UNKNOWN_PROPERTY");
  return { type: shape, atom };
}

export function convertProperty({ key, value: raw }, { type, atom }) {
  return { key, type, value: parseValue(atom, raw) };
}

export function resolveProperty(predicate, properties) {
  return convertProperty(predicate, inferPropertyType(predicate.key, properties));
}

// One ephemeral derivation may be carried forward only after an entire
// successful guarded request. The caller owns the connection/version fence.
export function prepareOwnedPropertyMemo(previous, version, admitted) {
  let next = previous?.version === version && previous.admitted === admitted ? previous : undefined;
  return {
    resolve(predicate, properties) {
      if (next?.key === predicate.key) {
        admitted.filterPage([]);
        return convertProperty(predicate, next.inferred);
      }
      const inferred = inferPropertyType(predicate.key, properties);
      const converted = convertProperty(predicate, inferred);
      next = { admitted, version, key: predicate.key, inferred };
      return converted;
    },
    accepted: () => next,
  };
}
