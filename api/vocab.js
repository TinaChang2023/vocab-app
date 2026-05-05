// /api/vocab.js  — Vercel Serverless Function
// Fetches all words from two Notion databases and returns unified JSON.

const NOTION_API_KEY   = process.env.NOTION_API_KEY;
const DB_ENGLISH       = '34b596411bc880ad92bbe4b68a6409f7';
const DB_HAKKA         = '349596411bc8803c940af88e38cffa2b';
const NOTION_VERSION   = '2022-06-28';

// ─── helpers ────────────────────────────────────────────────────────────────

/** Extract plain text from a Notion rich_text or title array. */
function richText(arr) {
  if (!Array.isArray(arr) || arr.length === 0) return '';
  return arr.map(t => t.plain_text ?? '').join('');
}

/**
 * Fetch ALL pages from a Notion database, handling pagination automatically.
 * Notion returns max 100 results per request; we loop until has_more = false.
 */
async function fetchAllPages(databaseId) {
  const url = `https://api.notion.com/v1/databases/${databaseId}/query`;
  const headers = {
    'Authorization': `Bearer ${NOTION_API_KEY}`,
    'Notion-Version': NOTION_VERSION,
    'Content-Type': 'application/json',
  };

  let results = [];
  let startCursor = undefined;

  do {
    const body = { page_size: 100 };
    if (startCursor) body.start_cursor = startCursor;

    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const err = await res.text();
      throw new Error(`Notion API error (${res.status}) for DB ${databaseId}: ${err}`);
    }

    const data = await res.json();
    results = results.concat(data.results ?? []);
    startCursor = data.has_more ? data.next_cursor : undefined;
  } while (startCursor);

  return results;
}

/** Parse one Notion page from the ENGLISH database into a vocab entry. */
function parseEnglishPage(page) {
  const props = page.properties ?? {};
  return {
    word:     richText(props['Word']?.title)    || richText(props['Name']?.title) || '',
    meaning:  richText(props['Meaning']?.rich_text) || '',
    example:  richText(props['Example']?.rich_text) || '',
    phonetic: '',
    language: 'English',
  };
}

/** Parse one Notion page from the HAKKA database into a vocab entry. */
function parseHakkaPage(page) {
  const props = page.properties ?? {};
  return {
    word:     richText(props['Word']?.title)    || richText(props['Name']?.title) || '',
    meaning:  richText(props['Meaning']?.rich_text) || '',
    example:  '',
    phonetic: richText(props['Phonetic']?.rich_text) || '',
    language: 'Hakka',
  };
}

// ─── handler ────────────────────────────────────────────────────────────────

export default async function handler(req, res) {
  // CORS — allow the HTML file to call this from any origin during development
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=60'); // cache 5 min on Vercel edge

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET')     return res.status(405).json({ error: 'Method not allowed' });

  if (!NOTION_API_KEY) {
    return res.status(500).json({ error: 'NOTION_API_KEY environment variable is not set.' });
  }

  try {
    // Fetch both databases in parallel
    const [englishPages, hakkaPages] = await Promise.all([
      fetchAllPages(DB_ENGLISH),
      fetchAllPages(DB_HAKKA),
    ]);

    const englishWords = englishPages
      .map(parseEnglishPage)
      .filter(w => w.word.trim() !== '');   // skip empty/archived rows

    const hakkaWords = hakkaPages
      .map(parseHakkaPage)
      .filter(w => w.word.trim() !== '');

    const combined = [...englishWords, ...hakkaWords];

    return res.status(200).json(combined);

  } catch (err) {
    console.error('[/api/vocab]', err);
    return res.status(500).json({
      error: 'Failed to fetch vocab from Notion.',
      detail: err.message,
    });
  }
}
