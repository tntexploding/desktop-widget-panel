const fs = require('node:fs');
const path = require('node:path');

const DATE_TIME_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(?:Z|[+-](\d{2}):(\d{2}))$/;
const MAX_ERRORS = 24;

function isValidDateTime(value) {
  const match = DATE_TIME_PATTERN.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const offsetHour = match[7] === undefined ? 0 : Number(match[7]);
  const offsetMinute = match[8] === undefined ? 0 : Number(match[8]);
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return month >= 1 && month <= 12
    && day >= 1 && day <= daysInMonth[month - 1]
    && hour <= 23 && minute <= 59 && second <= 59
    && offsetHour <= 23 && offsetMinute <= 59
    && Number.isFinite(Date.parse(value));
}

function valueType(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (Number.isInteger(value)) return 'integer';
  return typeof value;
}

function matchesType(value, expected) {
  if (expected === 'object') return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
  if (expected === 'array') return Array.isArray(value);
  if (expected === 'integer') return Number.isInteger(value);
  if (expected === 'number') return typeof value === 'number' && Number.isFinite(value);
  if (expected === 'null') return value === null;
  return typeof value === expected;
}

function resolveReference(rootSchema, reference) {
  if (!reference.startsWith('#/')) throw new Error(`Unsupported schema reference: ${reference}`);
  return reference.slice(2).split('/').reduce((current, segment) => {
    const key = segment.replace(/~1/g, '/').replace(/~0/g, '~');
    return current?.[key];
  }, rootSchema);
}

function sameValue(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function appendError(errors, instancePath, message) {
  if (errors.length < MAX_ERRORS) errors.push({ path: instancePath, message });
}

function validateNode(value, schema, rootSchema, instancePath, errors) {
  if (!schema || errors.length >= MAX_ERRORS) return;

  if (schema.$ref) {
    validateNode(value, resolveReference(rootSchema, schema.$ref), rootSchema, instancePath, errors);
    return;
  }

  if (Array.isArray(schema.anyOf)) {
    const matched = schema.anyOf.some((candidate) => {
      const candidateErrors = [];
      validateNode(value, candidate, rootSchema, instancePath, candidateErrors);
      return candidateErrors.length === 0;
    });
    if (!matched) appendError(errors, instancePath, 'does not match any allowed shape');
    return;
  }

  if (Object.hasOwn(schema, 'const') && !sameValue(value, schema.const)) {
    appendError(errors, instancePath, `must equal ${JSON.stringify(schema.const)}`);
    return;
  }
  if (Array.isArray(schema.enum) && !schema.enum.some((candidate) => sameValue(value, candidate))) {
    appendError(errors, instancePath, 'contains an unsupported value');
    return;
  }

  const allowedTypes = Array.isArray(schema.type) ? schema.type : schema.type ? [schema.type] : [];
  if (allowedTypes.length > 0 && !allowedTypes.some((expected) => matchesType(value, expected))) {
    appendError(errors, instancePath, `must be ${allowedTypes.join(' or ')}, received ${valueType(value)}`);
    return;
  }

  if (typeof value === 'string') {
    if (Number.isInteger(schema.maxLength) && Array.from(value).length > schema.maxLength) {
      appendError(errors, instancePath, `must contain at most ${schema.maxLength} characters`);
    }
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) {
      appendError(errors, instancePath, 'does not match the required pattern');
    }
    if (schema.format === 'date-time' && !isValidDateTime(value)) {
      appendError(errors, instancePath, 'must be an RFC 3339 date-time');
    }
  }

  if (typeof value === 'number' && Number.isFinite(value)) {
    if (typeof schema.minimum === 'number' && value < schema.minimum) {
      appendError(errors, instancePath, `must be at least ${schema.minimum}`);
    }
    if (typeof schema.maximum === 'number' && value > schema.maximum) {
      appendError(errors, instancePath, `must be at most ${schema.maximum}`);
    }
  }

  if (Array.isArray(value)) {
    if (Number.isInteger(schema.maxItems) && value.length > schema.maxItems) {
      appendError(errors, instancePath, `must contain at most ${schema.maxItems} items`);
    }
    if (schema.items) {
      value.forEach((item, index) => validateNode(item, schema.items, rootSchema, `${instancePath}/${index}`, errors));
    }
  }

  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const properties = schema.properties || {};
    for (const requiredKey of schema.required || []) {
      if (!Object.hasOwn(value, requiredKey)) {
        appendError(errors, `${instancePath}/${requiredKey}`, 'is required');
      }
    }
    for (const [key, child] of Object.entries(value)) {
      if (Object.hasOwn(properties, key)) {
        validateNode(child, properties[key], rootSchema, `${instancePath}/${key}`, errors);
      } else if (schema.additionalProperties === false) {
        appendError(errors, `${instancePath}/${key}`, 'is not allowed');
      }
    }
  }
}

function createBriefValidator(schemaPath) {
  const resolvedPath = path.resolve(schemaPath);
  const schema = JSON.parse(fs.readFileSync(resolvedPath, 'utf8').replace(/^\uFEFF/, ''));
  return {
    schema,
    validate(value) {
      const errors = [];
      validateNode(value, schema, schema, '$', errors);
      return { valid: errors.length === 0, errors };
    },
  };
}

module.exports = { createBriefValidator };
