// Logs suspected adoptions by comparing Supabase and API data (no DB changes)
// Logs suspected adoptions by comparing Supabase and API data (no DB changes)
import { createClient } from '@supabase/supabase-js';

export async function checkForAdoptionsApiOnly(apiUrl: string) {
  const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!SUPABASE_URL || !SUPABASE_KEY) throw new Error('Supabase env vars not set');
  const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

  // 1. Get all dogs with status 'available' from Supabase
  const { data: availableDogs, error } = await supabase
    .from('dogs')
    .select('id, name, location, url, status')
    .eq('status', 'available');
  if (error) {
    console.error('[adoption-check-api] Error fetching available dogs:', error);
    return;
  }
  if (!availableDogs || availableDogs.length === 0) {
    console.log('[adoption-check-api] No available dogs to check.');
    return;
  }

  // 2. Fetch the latest available-animals JSON from the API endpoint
  let apiDogIds: Set<number> = new Set();
  try {
    const res = await fetch(apiUrl);
    if (!res.ok) {
      console.error(`[adoption-check-api] Failed to fetch available-animals JSON: ${apiUrl} (status: ${res.status})`);
      return;
    }
    const data = await res.json() as { animals?: Array<Record<string, unknown>> };
    if (!data.animals || !Array.isArray(data.animals)) {
      console.error(`[adoption-check-api] No animals array in JSON: ${apiUrl}`);
      return;
    }
    apiDogIds = new Set(data.animals.map((a: Record<string, unknown>) => typeof a.nid === 'number' ? a.nid : parseInt(a.nid as string, 10)));
  } catch (err) {
    console.error('[adoption-check-api] Error fetching/parsing API data:', err);
    return;
  }

  // 3. Compare IDs and log suspected adoptions
  const suspectedAdoptions = availableDogs.filter(dog => !apiDogIds.has(dog.id));
  if (suspectedAdoptions.length === 0) {
    console.log('[adoption-check-api] No suspected adoptions. All available dogs are present in the API data.');
  } else {
    console.log(`[adoption-check-api] Suspected adoptions (present in DB, missing from API):`);
    for (const dog of suspectedAdoptions) {
      console.log(`  - ID: ${dog.id}, Name: ${dog.name}, Location: ${dog.location}, URL: ${dog.url}`);
    }
    console.log(`[adoption-check-api] Total suspected adoptions: ${suspectedAdoptions.length}`);
  }
}
// Check for adoptions by scraping each available dog's page
export async function checkForAdoptions() {
  // 1. Get all dogs with status 'available'
  const { data: availableDogs, error } = await supabase
    .from('dogs')
    .select('id, name, location, url, status')
    .eq('status', 'available');
  if (error) {
    console.error('[adoption-check] Error fetching available dogs:', error);
    return;
  }
  if (!availableDogs || availableDogs.length === 0) {
    console.log('[adoption-check] No available dogs to check.');
    return;
  }
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--disable-setuid-sandbox'] });
  for (const dog of availableDogs) {
    try {
      const page = await browser.newPage();
      await page.goto(dog.url, { waitUntil: 'networkidle2', timeout: 60000 });
      // Extract location and AHNM-A number from <iframe-animal> element's animal attribute (JSON) using page.evaluate (faster, more robust)
      const { location } = await page.evaluate(() => {
        const el = document.querySelector('iframe-animal');
        let location = '';
        // let ahnmA = null; // removed unused variable
        if (el && el.hasAttribute('animal')) {
          try {
            const animalObj = JSON.parse(el.getAttribute('animal') ?? '{}');
            location = animalObj.location || '';
            if (animalObj.uniqueId && typeof animalObj.uniqueId === 'string') {
              // const match = animalObj.uniqueId.match(/AHNM-A-(\d+)/); // removed unused variable
            }
          } catch {}
        }
        return { location };
      });
      // Log the dog's name and the value of the location field
      console.log(`[SCRAPER][LOCATION] Dog: ${dog.name} (ID: ${dog.id}), Location: '${location}'`);
      await page.close();
    } catch (err) {
      console.error(`[adoption-check] Error checking dog ${dog.name} (ID: ${dog.id}):`, err);
    }
  }
  await browser.close();
}
// Scraper for animalhumanenm.org and its iframes
// Uses node-fetch and cheerio for HTML parsing

import puppeteer from 'puppeteer';
import { toZonedTime } from 'date-fns-tz';
import { load } from 'cheerio';
import he from 'he';

// Define Dog type for mapping
type Dog = {
  id: number;
  name: string;
  location: string;
  origin: string;
  status: string;
  url: string;
  intake_date: string | null;
  length_of_stay_days: number | null;
  // Uses node-fetch and cheerio for HTML parsing
  birthdate: string | null;
  age_group: string;
  breed: string;
  secondary_breed: string;
  weight_group: string;
  color: string;
  bite_quarantine: number | null;
  returned: number | null;
  verified_adoption: number | null;
  'AHNM-A': number | null;
  latitude: string | null;
  longitude: string | null;
  notes: string;
  created_at: string;
  updated_at: string;
  scraped: boolean;
};

// Example: Scrape main page and extract iframe URLs
export async function getIframeUrls(mainUrl: string): Promise<string[]> {
  console.log('[scraper] Using base API endpoint (no filters needed)');
  
  // Base API endpoint returns ALL dogs from the shelter
  // Last verified: February 26, 2026
  // The individual saved_query URLs are just filtered views of this same data
  const knownEndpoints = [
    'https://new.shelterluv.com/api/v3/available-animals/1255',
  ];
  
  console.log('[scraper] Using', knownEndpoints.length, 'API endpoint');
  return knownEndpoints;
}

import fetch from 'node-fetch';
import { supabase } from '../lib/supabaseClient';
import { logDogHistory } from './dogHistory';
import { isReturningAhnmA } from '../lib/ahnmA';

const trimString = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

export async function scrapeAvailableAnimalsJson(jsonUrl: string): Promise<Dog[]> {
  try {
    const res = await fetch(jsonUrl);
    if (!res.ok) {
      console.error(`Failed to fetch available-animals JSON: ${jsonUrl} (status: ${res.status})`);
      return [];
    }
    const data = await res.json() as { animals?: Record<string, unknown>[] };
    if (!data.animals || !Array.isArray(data.animals)) {
      console.error(`No animals array in JSON: ${jsonUrl}`);
      return [];
    }
    
    // Filter to only include dogs (species === 'Dog')
    const dogs = data.animals.filter((animal: Record<string, unknown>) => {
      const species = typeof animal.species === 'string' ? animal.species : '';
      return species.toLowerCase() === 'dog';
    });
    console.log(`[SCRAPER] Filtered ${dogs.length} dogs from ${data.animals.length} total animals`);
    
    const today = new Date();
    const mapped: Dog[] = dogs.map((parsed: Record<string, unknown>, idx: number) => {
      // Helper for safe property extraction
      const getString = (obj: Record<string, unknown>, key: string): string => trimString(obj[key]);
      const getNumber = (obj: Record<string, unknown>, key: string): number => typeof obj[key] === 'number' ? obj[key] as number : (typeof obj[key] === 'string' ? parseInt(obj[key] as string, 10) : 0);

      const p = parsed;
      // Log the raw JSON for each dog
      console.log(`[SCRAPER][RAW] Dog #${idx + 1}:`, JSON.stringify(p));
      const intakeDate = p.intake_date ? new Date(getNumber(p, 'intake_date') * 1000) : null;
      let lengthOfStay: number | null = null;
      if (intakeDate) {
        // Calculate difference in days (UTC)
        const diffTime = today.setHours(0,0,0,0) - intakeDate.setHours(0,0,0,0);
        lengthOfStay = Math.floor(diffTime / (1000 * 60 * 60 * 24));
      }
      // Handle age_group as nested object and normalize to 'Puppy', 'Adult', or 'Senior'
      let ageGroupRaw = '';
      if (typeof p.age_group === 'object' && p.age_group !== null && 'name' in p.age_group) {
        ageGroupRaw = (p.age_group as { name?: string }).name || '';
      }
      let ageGroup = '';
      const ag = ageGroupRaw.toLowerCase();
      if (ag.includes('puppy')) {
        ageGroup = 'Puppy';
      } else if (ag.includes('senior')) {
        ageGroup = 'Senior';
      } else if (ag.includes('adult')) {
        ageGroup = 'Adult';
      } else {
        ageGroup = '';
      }
      // Final strict enforcement: only allow 'Puppy', 'Adult', 'Senior'
      if (!['Puppy', 'Adult', 'Senior'].includes(ageGroup)) {
        ageGroup = '';
      }
      // All dogs are adoptable unless their status is 'adopted'
      let status = 'available';
      if (typeof p.status === 'string' && p.status.trim().toLowerCase() === 'adopted') {
        status = 'adopted';
      }
      let location = getString(p, 'location');
      // --- EDGE CASE FIX: If location is empty and status is not 'adopted', set location to 'TBD' ---
      if ((!location || location.trim() === '') && status.trim().toLowerCase() !== 'adopted') {
        location = 'TBD';
      }
      // uniqueId comes back as e.g. "AHNM-A-8375"; pull out the numeric tag.
      const uniqueIdMatch = getString(p, 'uniqueId').match(/AHNM-A-(\d+)/);
      const ahnmA = uniqueIdMatch ? parseInt(uniqueIdMatch[1], 10) : null;
      const dogObj = {
        id: getNumber(p, 'nid'),
        name: getString(p, 'name'),
        location,
        origin: '', // Manual entry required
        status: status.trim(),
        url: getString(p, 'public_url'),
        intake_date: intakeDate ? intakeDate.toISOString().slice(0, 10) : null,
        length_of_stay_days: lengthOfStay,
        birthdate: p.birthday ? new Date(getNumber(p, 'birthday') * 1000).toISOString().slice(0, 10) : null,
        age_group: ageGroup,
        breed: getString(p, 'breed'),
        secondary_breed: getString(p, 'secondary_breed'),
        weight_group: getString(p, 'weight_group'),
        color: getString(p, 'secondary_color') ? `${getString(p, 'primary_color')} and ${getString(p, 'secondary_color')}` : getString(p, 'primary_color'),
        bite_quarantine: null, // Manual entry required
        returned: null, // Manual entry required
        verified_adoption: null, // Manual entry required; only scraper.ts's return-detection block sets this
        'AHNM-A': ahnmA,
        latitude: null, // Manual entry required
        longitude: null, // Manual entry required
        notes: getString(p, 'kennel_description') || '',
        // Only set created_at for new dogs; preserve for existing
        created_at: '', // will be set below if new or filled in later
        updated_at: new Date().toISOString(),
        scraped: true,
      };
      // Log the mapped dog object
      console.log(`[SCRAPER][MAPPED] Dog #${idx + 1}: id=${dogObj.id}, name=${dogObj.name}`);
      return dogObj;
    });
    console.log('Mapped dog data from available-animals JSON:', mapped);
    return mapped;
  } catch (err) {
    console.error('Error scraping available-animals JSON:', jsonUrl, err);
    return [];
  }
}

// Main entry for scheduled scraping
export async function runScraper() {
  const mainUrl = 'https://animalhumanenm.org/adopt/adoptable-dogs';
  console.log('Using mainUrl:', mainUrl);
  try {
    const allUrls = await getIframeUrls(mainUrl);
    console.log('[SCRAPER] All discovered URLs:', allUrls);
    // Filter for available-animals JSON endpoints
    const availableAnimalsUrls = allUrls.filter(url => url.includes('available-animals'));
    console.log('[SCRAPER] available-animals JSON URLs:', availableAnimalsUrls);
    if (availableAnimalsUrls.length === 0) {
      console.error('No available-animals JSON URLs found.');
      return;
    }
    // Fetch and merge all dogs from all endpoints
    let allDogs: Dog[] = [];
    const fs = await import('fs');
    const path = await import('path');
    for (const [i, jsonUrl] of availableAnimalsUrls.entries()) {
      try {
        const res = await fetch(jsonUrl);
        const text = await res.text();
        // Save raw response to file for debugging
        const filePath = path.join(process.cwd(), `public/debug-available-animals-${i + 1}.json`);
        fs.writeFileSync(filePath, text);
        console.log(`[SCRAPER] Saved raw JSON response for URL #${i + 1} to`, filePath);
        // Parse and process as before
        const data = JSON.parse(text);
        if (!data.animals || !Array.isArray(data.animals)) {
          console.error(`No animals array in JSON: ${jsonUrl}`);
          continue;
        }
        const dogDataArr = await scrapeAvailableAnimalsJson(jsonUrl);
        allDogs = allDogs.concat(dogDataArr);
      } catch (err) {
        console.error(`[SCRAPER] Error fetching/parsing JSON from ${jsonUrl}:`, err);
      }
    }
    // De-duplicate by dog id
    const dogMap = new Map<number, Dog>();
    for (const dog of allDogs) {
      dogMap.set(dog.id, dog);
    }
    const mergedDogs = Array.from(dogMap.values());

    // Save scraped dog IDs to public/latest_scraped_ids.json for UI set comparison
    try {
      const fs = await import('fs');
      const path = await import('path');
      console.log('[debug] Current working directory:', process.cwd());
      console.log('[debug] mergedDogs before writing IDs:', mergedDogs);
      const scrapedDogIds = mergedDogs.map(dog => dog.id);
      const filePath = path.join(process.cwd(), 'public', 'latest_scraped_ids.json');
      // Ensure the public directory exists
      const publicDir = path.join(process.cwd(), 'public');
      if (!fs.existsSync(publicDir)) {
        fs.mkdirSync(publicDir, { recursive: true });
      }
      // Write or create the file
      fs.writeFileSync(filePath, JSON.stringify(scrapedDogIds));
      console.log(`Saved ${scrapedDogIds.length} scraped dog IDs to public/latest_scraped_ids.json`);
    } catch (err) {
      console.error('Error saving scraped dog IDs to public/latest_scraped_ids.json:', err);
    }

    // Fetch name, location, status, and all manual fields for comparison
    // Fetch all previously available dogs (all statuses) for manual field preservation.
    // Paginated: Supabase/PostgREST caps an unpaginated select() at 1000 rows. The dogs
    // table has grown past that, so a single select() was silently dropping rows, which
    // made the scraper treat already-seen dogs as brand new on every run.
    const prevDogs = [];
    let prevFetchError: unknown = null;
    {
      const pageSize = 1000;
      let from = 0;
      while (true) {
        const { data: page, error } = await supabase
          .from('dogs')
          .select('id,location,status,name,url,origin,latitude,longitude,bite_quarantine,returned,verified_adoption,created_at,scraped,"AHNM-A"')
          .order('id', { ascending: true })
          .range(from, from + pageSize - 1);
        if (error) {
          prevFetchError = error;
          break;
        }
        if (!page || page.length === 0) break;
        prevDogs.push(...page);
        if (page.length < pageSize) break;
        from += pageSize;
      }
    }
    if (prevFetchError) {
      console.error('Error fetching previous dogs:', prevFetchError);
    }
    // Maps for quick lookup
    // `statusMap.get(id) ?? null` collapses "no prior row" and "prior row with a
    // null status column" into the same JS `null`, which isn't good enough to tell
    // a manually-entered Available Soon dog (status=null, exists) apart from a dog
    // with no prior row at all (the old-adoption-return case) -- so existence is
    // tracked separately here.
    const existingIds = new Set<number>();
    const locationMap = new Map<number, string>();
    const statusMap = new Map<number, string>();
    const nameMap = new Map<number, string>();
    const originMap = new Map<number, string>();
    const latitudeMap = new Map<number, string | null>();
    const longitudeMap = new Map<number, string | null>();
    const biteQuarantineMap = new Map<number, number | null>();
    const returnedMap = new Map<number, number | null>();
    const verifiedAdoptionMap = new Map<number, number | null>();
    // The highest AHNM-A number known before this run. Computed from the pre-run
    // snapshot (not mergedDogs) so a brand-new dog is never compared against a
    // ceiling that already includes itself.
    let maxKnownAhnmA = 0;
    if (prevDogs) {
      for (const d of prevDogs) {
        existingIds.add(d.id);
        locationMap.set(d.id, trimString(d.location));
        // Always trim status from DB
        statusMap.set(d.id, typeof d.status === 'string' ? d.status.trim() : d.status);
        nameMap.set(d.id, trimString(d.name));
        originMap.set(d.id, d.origin);
        latitudeMap.set(d.id, d.latitude);
        longitudeMap.set(d.id, d.longitude);
        biteQuarantineMap.set(d.id, d.bite_quarantine);
        returnedMap.set(d.id, d.returned);
        verifiedAdoptionMap.set(d.id, d.verified_adoption);
        const prevAhnmA = (d as { 'AHNM-A'?: unknown })['AHNM-A'];
        if (typeof prevAhnmA === 'number' && prevAhnmA > maxKnownAhnmA) {
          maxKnownAhnmA = prevAhnmA;
        }
      }
    }

    // Preserve manual fields and created_at for mergedDogs
    for (const dog of mergedDogs) {
      // Preserve created_at for existing dogs, unless Available Soon and scraped for the first time
      const prevDog = prevDogs?.find(d => d.id === dog.id);
      if (prevDog && prevDog.created_at) {
        // Type assertion to allow access to scraped property if it exists
        const prevDogWithScraped = prevDog as typeof prevDog & { scraped?: boolean };
        const prevScraped = typeof prevDogWithScraped.scraped !== 'undefined' ? prevDogWithScraped.scraped : undefined;
        if ((prevScraped === false || prevScraped === null || typeof prevScraped === 'undefined') && (prevDog.status === null || prevDog.status === undefined) && dog.scraped === true) {
          // Update created_at to now and mark as scraped
          const now = new Date();
          let iso = now.toISOString();
          if (!iso.endsWith('Z')) iso = iso + 'Z';
          dog.created_at = iso;
          console.log('[SCRAPER] Updated created_at for first-time scraped Available Soon dog:', {
            id: dog.id,
            name: dog.name,
            local: now.toString(),
            utc: dog.created_at
          });
        } else {
          dog.created_at = prevDog.created_at;
        }
      } else {
        const now = new Date();
        let iso = now.toISOString();
        if (!iso.endsWith('Z')) iso = iso + 'Z';
        dog.created_at = iso;
        console.log('[SCRAPER] New dog created:', {
          id: dog.id,
          name: dog.name,
          local: now.toString(),
          utc: dog.created_at
        });
      }
      const existingOrigin = originMap.get(dog.id);
      if (existingOrigin && existingOrigin.trim() !== '') {
        dog.origin = existingOrigin;
      }
      const existingLat = latitudeMap.get(dog.id);
      if (existingLat && existingLat !== null) {
        dog.latitude = existingLat;
      }
      const existingLng = longitudeMap.get(dog.id);
      if (existingLng && existingLng !== null) {
        dog.longitude = existingLng;
      }
      const existingBite = biteQuarantineMap.get(dog.id);
      if (existingBite !== undefined && existingBite !== null) {
        dog.bite_quarantine = existingBite;
      }
      const existingReturned = returnedMap.get(dog.id);
      if (existingReturned !== undefined && existingReturned !== null) {
        dog.returned = existingReturned;
      }
      const existingVerifiedAdoption = verifiedAdoptionMap.get(dog.id);
      if (existingVerifiedAdoption !== undefined && existingVerifiedAdoption !== null) {
        dog.verified_adoption = existingVerifiedAdoption;
      }
    }

    // Log changes for dogs still present

      // Prepare prevAvailableDogs for adoption/status-change logic (always trim status)
      // const prevAvailableDogs = prevDogs ? prevDogs.filter(d => typeof d.status === 'string' && d.status.trim() === 'available') : []; // removed unused variable
    for (const dog of mergedDogs) {
      // Location change with extra logging
      const oldLocation = locationMap.get(dog.id) ?? null;
      const newLocation = dog.location ?? null;
      const normOldLocation = oldLocation ? oldLocation.trim() : '';
      const normNewLocation = newLocation ? newLocation.trim() : '';
      console.log(`[debug] Checking location for dog ID ${dog.id} (${dog.name}): old='${oldLocation}' new='${newLocation}' | normOld='${normOldLocation}' normNew='${normNewLocation}'`);
      // Log location change if locations differ (including null/empty to non-empty transitions)
      if (normOldLocation !== normNewLocation) {
        console.log(`[debug] Location change detected for dog ID ${dog.id} (${dog.name}): '${normOldLocation}' -> '${normNewLocation}'`);
        await logDogHistory({
          dogId: dog.id,
          eventType: 'location_change',
          oldValue: oldLocation,
          newValue: newLocation,
          notes: 'Location updated by scraper'
        });
        await supabase
          .from('dogs')
          .update({ location: newLocation })
          .eq('id', dog.id);
        console.error(`Location change detected for dog ID ${dog.id} (${dog.name}): '${oldLocation}' -> '${newLocation}'`);
      }
      // Status change
      const oldStatus = statusMap.get(dog.id) ?? null;
      const newStatus = dog.status ?? null;
      if (oldStatus && newStatus && oldStatus !== newStatus) {
        await logDogHistory({
          dogId: dog.id,
          eventType: 'status_change',
          oldValue: oldStatus,
          newValue: newStatus,
          notes: 'Status updated by scraper'
        });
        const statusUpdatePayload: Record<string, unknown> = { status: newStatus };
        if (oldStatus === 'adopted' && newStatus === 'available') {
          const newReturnedCount = (typeof dog.returned === 'number' ? dog.returned : 0) + 1;
          dog.returned = newReturnedCount;
          statusUpdatePayload.returned = newReturnedCount;
          // A dog coming back from 'adopted' means that adoption didn't stick, so any
          // earlier verified_adoption flag for it is no longer accurate. check-adoptions-api.ts
          // also resets this for the same transition, but it only looks at dogs still marked
          // 'adopted' in the DB -- since this block already flips status to 'available' above,
          // that check never sees this dog if this block catches the transition first.
          dog.verified_adoption = 0;
          statusUpdatePayload.verified_adoption = 0;
        }
        const { error: statusUpdateError } = await supabase
          .from('dogs')
          .update(statusUpdatePayload)
          .eq('id', dog.id);
        if (statusUpdateError) {
          console.error(`[scraper] Error updating status/returned/verified_adoption for dog ID ${dog.id} (${dog.name}):`, statusUpdateError);
        }
        console.error(`Status change detected for dog ID ${dog.id} (${dog.name}): '${oldStatus}' -> '${newStatus}'`);
      }
      // Available Soon (status=null) -> available is a real transition too, but it
      // never hits the block above since oldStatus is null there. It needs its own
      // dog_history record: both for the audit trail, and so the UI's "did this
      // dog's null->available change happen today" check (which the low-AHNM-A
      // branch below relies on to tell manually-entered foster puppies apart from
      // genuine old-adoption returns) has something to find.
      const existsInDb = existingIds.has(dog.id);
      if (existsInDb && oldStatus === null && newStatus === 'available') {
        await logDogHistory({
          dogId: dog.id,
          eventType: 'status_change',
          oldValue: null,
          newValue: newStatus,
          notes: 'Status updated by scraper (Available Soon -> Available)'
        });
        await supabase
          .from('dogs')
          .update({ status: newStatus })
          .eq('id', dog.id);
        console.error(`Status change detected for dog ID ${dog.id} (${dog.name}): 'Available Soon (null)' -> '${newStatus}'`);
      }
      // A dog with NO PRIOR ROW AT ALL, whose AHNM-A number already existed before
      // this run (i.e. not higher than maxKnownAhnmA), is resurfacing from an old
      // adoption that predates our database -- it never goes through 'adopted' here
      // either, so neither block above catches it. Dogs that DID already exist
      // (e.g. manually entered Available Soon placeholders, handled just above) are
      // excluded: a prior row with a non-adopted status is conclusive proof the dog
      // isn't an old-adoption return, regardless of what its AHNM-A number is.
      if (!existsInDb && newStatus === 'available' && isReturningAhnmA(dog['AHNM-A'], maxKnownAhnmA)) {
        const newReturnedCount = (typeof dog.returned === 'number' ? dog.returned : 0) + 1;
        dog.returned = newReturnedCount;
        await supabase
          .from('dogs')
          .update({ returned: newReturnedCount })
          .eq('id', dog.id);
        console.log(`[scraper] Low-AHNM-A return detected for dog ID ${dog.id} (${dog.name}): returned count -> ${newReturnedCount}`);
      }
      // Name change
      const oldName = nameMap.get(dog.id) ?? null;
      const newName = dog.name ?? null;
      if (oldName && newName && oldName !== newName) {
        await logDogHistory({
          dogId: dog.id,
          eventType: 'name_change',
          oldValue: oldName,
          newValue: newName,
          notes: 'Name updated by scraper'
        });
        await supabase
          .from('dogs')
          .update({ name: newName })
          .eq('id', dog.id);
        console.error(`Name change detected for dog ID ${dog.id}: '${oldName}' -> '${newName}'`);
      }
      // Origin change
      const oldOrigin = originMap.get(dog.id) ?? null;
      const newOrigin = dog.origin ?? null;
      if (oldOrigin && newOrigin && oldOrigin !== newOrigin) {
        await logDogHistory({
          dogId: dog.id,
          eventType: 'origin_change',
          oldValue: oldOrigin,
          newValue: newOrigin,
          notes: 'Origin updated by scraper'
        });
        await supabase
          .from('dogs')
          .update({ origin: newOrigin })
          .eq('id', dog.id);
        console.error(`Origin change detected for dog ID ${dog.id}: '${oldOrigin}' -> '${newOrigin}'`);
      }
    }

    // Log status_change for dogs previously available or Available Soon but now missing (check web page location before marking as adopted)
    // Include both status='available' and status=null (Available Soon) dogs
    const prevAvailableAndSoonDogs = prevDogs ? prevDogs.filter(d => {
      const status = typeof d.status === 'string' ? d.status.trim() : d.status;
      return status === 'available' || status === null || status === undefined;
    }) : [];
    
    if (prevAvailableAndSoonDogs.length > 0) {
      const mergedDogIds = new Set(mergedDogs.map(d => d.id));
      // Debug: log all missing dogs being checked
      const missingDogs = prevAvailableAndSoonDogs.filter(prevDog => !mergedDogIds.has(prevDog.id));
      console.log(`[debug] Missing dogs to check (not in mergedDogs, status=available or null):`, missingDogs.map(d => ({ id: d.id, name: d.name, location: d.location, status: d.status })));
      for (const prevDog of prevAvailableAndSoonDogs) {
        if (!mergedDogIds.has(prevDog.id)) {
          try {
            const mergedDogUrlMap = new Map<number, string>();
            for (const dog of mergedDogs) {
              mergedDogUrlMap.set(dog.id, dog.url);
            }
            const urlToCheck = mergedDogUrlMap.get(prevDog.id) || prevDog.url;
            if (!urlToCheck) {
              console.warn(`[scraper] No valid url for missing dog ${prevDog.name} (ID: ${prevDog.id}), skipping adoption check.`);
              continue;
            }
            
            console.log(`[scraper] Fetching missing dog page: ${urlToCheck}`);
            const res = await fetch(urlToCheck);
            if (!res.ok) {
              console.error(`[scraper] Failed to fetch embed page for dog ${prevDog.name} (ID: ${prevDog.id}): HTTP ${res.status}`);
              continue;
            }
            
            const html = await res.text();
            const $ = load(html);
            
            let location = '';
            let nameFromPage = '';
            try {
              // Extract both location and name from visible HTML structure
              // Find all divs with class 'inline-flex' and text 'Location'
              const labelDivs = $('div.inline-flex');
              labelDivs.each((_, el) => {
                const text = $(el).text().trim().toLowerCase();
                if (text === 'location') {
                  let sibling = $(el).next();
                  while (sibling.length) {
                    if (sibling.hasClass('pl-2')) {
                      location = sibling.text().trim();
                      break;
                    }
                    sibling = sibling.next();
                  }
                }
              });

              // Extract name from h1
              const h1Element = $('h1');
              if (h1Element.length) {
                nameFromPage = h1Element.text().trim();
              }
              
              if (!location || !nameFromPage) {
                // Fallback: Use :animal attribute if visible HTML extraction fails
                const iframeAnimal = $('iframe-animal');
                let raw = '';
                if (iframeAnimal.length) {
                  const animalAttr = iframeAnimal.attr('animal') ?? '';
                  const colonAnimalAttr = iframeAnimal.attr(':animal') ?? '';
                  if (animalAttr) {
                    raw = animalAttr;
                  } else if (colonAnimalAttr) {
                    raw = he.decode(colonAnimalAttr);
                  }
                  
                  if (raw) {
                    try {
                      const animalObj = JSON.parse(raw);
                      if (!location) location = trimString(animalObj.location);
                      if (!nameFromPage) nameFromPage = trimString(animalObj.name);
                    } catch (parseErr) {
                      // Regex fallback
                      const locationMatch = raw.match(/"location"\s*:\s*"([^"]*)"/);
                      if (locationMatch && locationMatch[1]) {
                        location = locationMatch[1].trim();
                      }
                      const nameMatch = raw.match(/"name"\s*:\s*"([^"]*)"/);
                      if (nameMatch && nameMatch[1]) {
                        nameFromPage = nameMatch[1].trim();
                      }
                    }
                  }
                }
              }
            } catch (selErr) {
              // If extraction fails, log the error
              console.error(`[scraper] Could not extract location/name for dog ${prevDog.name} (ID: ${prevDog.id}):`, selErr);
              location = '';
              nameFromPage = '';
            }
            console.log(`[scraper] Raw location value for dog ID ${prevDog.id} (${prevDog.name}): '${location}'`);
            console.log(`[scraper] Raw name value for dog ID ${prevDog.id} (${prevDog.name}): '${nameFromPage}'`);
            
            // Check for name change
            const normalizedPrevName = trimString(prevDog.name);
            if (nameFromPage && nameFromPage !== normalizedPrevName) {
              await logDogHistory({
                dogId: prevDog.id,
                eventType: 'name_change',
                oldValue: normalizedPrevName,
                newValue: nameFromPage,
                notes: `Name updated for missing dog during scrape.`
              });
              await supabase
                .from('dogs')
                .update({ name: nameFromPage })
                .eq('id', prevDog.id);
              console.log(`[scraper] Updated name for missing dog ID ${prevDog.id}: '${prevDog.name}' -> '${nameFromPage}'`);
            }
            
            // Debug logging for TBD edge case
            console.log(`[scraper][TBD-CHECK] Dog ID ${prevDog.id} (${prevDog.name}): scraped location='${location}', db location='${prevDog.location}'`);
            
            if (!location || location.trim() === '') {
              // --- EDGE CASE FIX: If scraped location is empty but current dogs.location is 'TBD', skip all updates ---
              const normalizedDbLocation = typeof prevDog.location === 'string' ? prevDog.location.trim() : prevDog.location;
              if (normalizedDbLocation === 'TBD') {
                console.log(`[scraper] ✓ SKIPPING UPDATES for dog ID ${prevDog.id} (${prevDog.name}): scraped location is empty but current location is 'TBD' (manual entry for new arrival)`);
                continue;
              }
              
              // Check if most recent location (new_value) in dog_history contains 'Clinic'
              let lastLocation = prevDog.location || '';
              // Try to get last new_value from dog_history (location_change)
              const { data: history, error: histErr } = await supabase
                .from('dog_history')
                .select('new_value')
                .eq('dog_id', prevDog.id)
                .eq('event_type', 'location_change')
                .order('id', { ascending: false })
                .limit(1);
              if (!histErr && history && history.length > 0) {
                lastLocation = history[0].new_value || lastLocation;
              }
              if (lastLocation && lastLocation.toLowerCase().includes('clinic')) {
                // Set status to pending_review and location to 'unknown'
                console.log(`[scraper][CLINIC-PATH] Marking dog ID ${prevDog.id} (${prevDog.name}) as pending_review`);
                await logDogHistory({
                  dogId: prevDog.id,
                  name: prevDog.name,
                  eventType: 'status_change',
                  oldValue: 'available',
                  newValue: 'pending_review',
                  notes: `Location empty and most recent location in dog_history contains 'Clinic'. Marked as pending_review.`
                });
                const updateResult = await supabase
                  .from('dogs')
                  .update({ status: 'pending_review', location: 'unknown' })
                  .eq('id', prevDog.id);
                if (updateResult.error) {
                  console.error(`[pending-review-update] ERROR updating dogs table for dog ID ${prevDog.id} (${prevDog.name}):`, updateResult.error);
                } else {
                  console.log(`[pending-review-update] Update result for dog ID ${prevDog.id} (${prevDog.name}):`, updateResult);
                }
                console.error(`Status/location change detected for dog ID ${prevDog.id} (${prevDog.name}): 'available' -> 'pending_review', location set to 'unknown', most recent location in dog_history contains 'Clinic'.`);
              } else {
                // Get current date in America/Denver (MST) as YYYY-MM-DD
                console.log(`[scraper][ADOPTION-PATH] ❌ MARKING dog ID ${prevDog.id} (${prevDog.name}) AS ADOPTED (THIS SHOULD NOT HAPPEN FOR TBD DOGS!)`);
                const { format: formatTz } = await import('date-fns-tz');
                const now = new Date();
                const timeZone = 'America/Denver';
                const mstNow = toZonedTime(now, timeZone);
                const adoptionDate = formatTz(mstNow, 'yyyy-MM-dd', { timeZone });
                // Log location_change
                await logDogHistory({
                  dogId: prevDog.id,
                  name: prevDog.name,
                  eventType: 'location_change',
                  oldValue: prevDog.location,
                  newValue: null,
                  notes: `Location cleared (adopted) at ${adoptionDate}`
                });
                // Log status_change
                await logDogHistory({
                  dogId: prevDog.id,
                  name: prevDog.name,
                  eventType: 'status_change',
                  oldValue: 'available',
                  newValue: 'adopted',
                  notes: `Dog no longer present in available-animals JSON and location is empty; likely adopted at ${adoptionDate}.`,
                  adopted_date: adoptionDate
                });
                // Update dog record in DB (set location to NULL)
                const updateResult = await supabase
                  .from('dogs')
                  .update({ status: 'adopted', location: null, adopted_date: adoptionDate })
                  .eq('id', prevDog.id);
                if (updateResult.error) {
                  console.error(`[adoption-update] ERROR updating dogs table for dog ID ${prevDog.id} (${prevDog.name}):`, updateResult.error);
                } else {
                  console.log(`[adoption-update] Update result for dog ID ${prevDog.id} (${prevDog.name}):`, updateResult);
                }
                console.error(`Status/location change detected for dog ID ${prevDog.id} (${prevDog.name}): 'available' -> 'adopted', location cleared (missing from new scrape, location empty)`);
              }
            } else if (location !== prevDog.location) {
              // If location changed but not adopted, update dogs table and log
              // For Available Soon dogs (status=null), ONLY set status to 'available' if they've been scraped before (scraped=TRUE)
              // This prevents manually added dogs (scraped=FALSE) from being marked as available before they appear on the website
              const prevStatus = typeof prevDog.status === 'string' ? prevDog.status.trim() : prevDog.status;
              const shouldUpdateStatus = (prevStatus === null || prevStatus === undefined) && location && location.trim() !== '' && prevDog.scraped === true;
              
              await logDogHistory({
                dogId: prevDog.id,
                eventType: 'location_change',
                oldValue: prevDog.location,
                newValue: location,
                notes: `Location updated for missing dog during scrape${shouldUpdateStatus ? ' (Available Soon -> Available)' : ''}.`
              });
              
              const updateFields: { location: string; status?: string } = { location };
              if (shouldUpdateStatus) {
                updateFields.status = 'available';
                await logDogHistory({
                  dogId: prevDog.id,
                  eventType: 'status_change',
                  oldValue: prevStatus,
                  newValue: 'available',
                  notes: `Status updated from Available Soon (null) to available due to location assignment.`
                });
              }
              
              await supabase
                .from('dogs')
                .update(updateFields)
                .eq('id', prevDog.id);
              console.log(`[scraper] Updated location for missing dog ID ${prevDog.id} (${prevDog.name}): '${prevDog.location}' -> '${location}'${shouldUpdateStatus ? ' and status: null -> available' : ''}`);
            } else {
              console.log(`[scraper] Dog ID ${prevDog.id} (${prevDog.name}) missing from JSON but location is not empty and unchanged; not marking as adopted.`);
            }
          } catch (err) {
            console.error(`[scraper] Error checking location for missing dog ${prevDog.name} (ID: ${prevDog.id}):`, err);
          }
        }
      }
    }

    // Set scraped=true for all scraped dogs
    for (const dog of mergedDogs) {
      dog.scraped = true;
    }

    // Upsert all merged dogs into Supabase
    const { error } = await supabase
      .from('dogs')
      .upsert(mergedDogs, { onConflict: 'id' });
    if (error) {
      const dogIds = mergedDogs.map(d => d.id).join(', ');
      const dogNames = mergedDogs.map(d => d.name).join(', ');
      console.error(`Supabase upsert error:`, error, `Dog IDs: ${dogIds}`, `Dog Names: ${dogNames}`);
    } else {
      console.log(`Upserted ${mergedDogs.length} dogs to Supabase.`);
    }

    // --- NEW LOGIC: Update created_at and status for manually added dogs now scraped ---
    // Find all dogs with status == NULL
    const { data: manualDogs, error: manualError } = await supabase
      .from('dogs')
      .select('id, created_at, status, scraped, notes')
      .is('status', null);
    if (manualError) {
      console.error('Error fetching manually added dogs:', manualError);
    } else if (manualDogs && manualDogs.length > 0) {
      // For each, if the dog is now scraped, update created_at and status
      const now = new Date().toISOString();
      for (const dog of manualDogs) {
        if (dog.scraped) {
          const currentNotes = typeof dog.notes === 'string' ? dog.notes : '';
          const hasManualAvailableSoonNote = currentNotes.toLowerCase().includes('available soon');
          const updateFields: { created_at: string; status: string; notes?: string | null } = {
            created_at: now,
            status: 'available',
          };

          if (hasManualAvailableSoonNote) {
            updateFields.notes = null;
          }

          await supabase
            .from('dogs')
            .update(updateFields)
            .eq('id', dog.id);
          console.log(`[scraper] Updated manually added dog ID ${dog.id}: set created_at to now and status to 'available'${hasManualAvailableSoonNote ? ", cleared manual 'Available Soon' note" : ''}`);
        }
      }
    }

    // Set scraped=false for all dogs not in the latest scrape
    // (REMOVED) Do not set scraped=false for any dog. scraped only transitions from FALSE to TRUE.
    // Automatic backup after scraping
    try {
      const fs = await import('fs');
      const path = await import('path');
      const supabaseUrl = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
      const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
      
      if (!supabaseUrl || !supabaseKey) {
        console.log('[SCRAPER][BACKUP] Skipping backup: Supabase credentials not available');
        return;
      }
      
      const { createClient } = await import('@supabase/supabase-js');
      const supabaseBackup = createClient(supabaseUrl, supabaseKey);

      async function backupTable(table: string, outFile: string) {
        const { data, error } = await supabaseBackup.rpc('pg_export_table', { table_name: table });
        if (error) {
          console.error(`[SCRAPER][BACKUP] Error exporting ${table}:`, error);
          return;
        }
        fs.writeFileSync(outFile, data);
        console.log(`[SCRAPER][BACKUP] Backed up ${table} to ${outFile}`);
      }

      const backupDir = path.join(process.cwd(), 'backups');
      if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir);
      await backupTable('dogs', path.join(backupDir, 'dogs_rows.sql'));
      await backupTable('dog_history', path.join(backupDir, 'dog_history_rows.sql'));
      console.log('[SCRAPER] Backed up dogs and dog_history tables after scrape.');
    } catch (backupErr) {
      console.error('[SCRAPER] Error during automatic backup:', backupErr);
    }
  } catch (err) {
    console.error('Error in runScraper:', err);
  }
}
