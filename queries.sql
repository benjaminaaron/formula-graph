-- Example questions for the SQLite index (npm run index → data/index.sqlite).
--   sqlite3 -header -column data/index.sqlite < queries.sql
-- A "motif" is a subtree's shape with its variables renumbered (a · b / c), the same
-- shapes and ids as fgd:motif-<id> in the knowledge graph.

-- Formulas per source, and how many parsed.
SELECT source, COUNT(*) AS formulas, SUM(status = 'ok') AS parsed,
       ROUND(100.0 * SUM(status = 'ok') / COUNT(*), 1) AS pct
FROM formula GROUP BY source ORDER BY formulas DESC;

-- What kinds of statement each source holds (equation, inequality, system…).
SELECT source, type, COUNT(*) AS n FROM formula WHERE status = 'ok'
GROUP BY source, type ORDER BY source, n DESC;

-- Shapes shared across sources, with at least three operators.
SELECT label, ops, formulas, laws, source_list FROM overlaps
WHERE sources >= 2 AND ops >= 3 ORDER BY sources DESC, laws DESC LIMIT 20;

-- Every formula whose whole shape is a = b · c / d.
SELECT f.source, f.label, f.latex FROM formula f JOIN motif m ON m.id = f.motif
WHERE m.label = 'a = b · c / d' ORDER BY f.source, f.label LIMIT 20;

-- Where √(a² + b²) — a Euclidean norm — sits inside larger formulas, and how deep.
SELECT f.source, f.label, s.path, s.depth FROM subtree s
JOIN formula f ON f.id = s.formula JOIN motif m ON m.id = s.motif
WHERE m.label = '√(a^2 + b^2)' ORDER BY s.depth DESC LIMIT 20;

-- Operators by how many law families use them.
SELECT s.op, COUNT(DISTINCT f.family) AS laws, COUNT(*) AS nodes FROM subtree s
JOIN formula f ON f.id = s.formula GROUP BY s.op ORDER BY laws DESC LIMIT 25;

-- What a shape's slots stand for: the quantities filling a = b / c across sources.
SELECT f.source, f.label, GROUP_CONCAT(y.name || ' = ' || y.meaning, '; ') AS symbols
FROM formula f JOIN motif m ON m.id = f.motif JOIN symbol y ON y.formula = f.id
WHERE m.label = 'a = b / c' GROUP BY f.id LIMIT 20;

-- The same law in two sources (identity links, not structural likeness).
SELECT a.source, a.label, b.source AS twin_source, b.label AS twin
FROM formula a JOIN formula b ON b.id = a.same_as LIMIT 20;

-- Equations whose sides disagree in dimension, with each symbol's quantity and dimension.
SELECT f.source, f.label, f.latex, GROUP_CONCAT(y.name || ': ' || y.meaning || ' [' || y.dimension || ']', '; ') AS symbols
FROM formula f JOIN symbol y ON y.formula = f.id
WHERE f.dimensions = 'inconsistent' GROUP BY f.id;

-- How many formulas each source lets us check dimensionally.
SELECT source, dimensions, COUNT(*) AS formulas FROM formula
WHERE dimensions IS NOT NULL GROUP BY source, dimensions;
