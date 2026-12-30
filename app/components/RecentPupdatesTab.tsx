"use client";
import React, { useState } from "react";
type Dog = { id: number; name: string; intake_date: string; created_at: string };
import { useQuery } from '@tanstack/react-query';
import { supabase, fetchAllRows } from "../lib/supabaseClient";
import { isSameDay, format } from 'date-fns';
import { toZonedTime } from 'date-fns-tz';
import { parseUtcTimestamp } from "../lib/dateUtils";
import { isReturningAhnmA } from "@/lib/ahnmA";

const sortDogsByName = <T extends { name: string | null | undefined }>(dogs: T[]) =>
  [...dogs].sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''));

export default function RecentPupdatesTab() {
  // Get today's date in YYYY-MM-DD
  // Use UTC date for comparison
  const todayUTC = new Date();

  // Query for dogs with status: null (Available Soon)
  const { data: availableSoonDogs, isLoading: isLoadingAvailableSoon } = useQuery({
    queryKey: ['availableSoonDogs'],
    queryFn: async () => {
      const { data: soonDogs, error: errorSoon } = await supabase
        .from('dogs')
        .select('id, name, intake_date, created_at, notes, location')
        .is('status', null);
      if (errorSoon || !soonDogs) return [];
      // Only include dogs with 'Available Soon' in notes and exclude those whose location contains 'Trial Adoption'
      return soonDogs.filter(dog => {
        const isAvailableSoon = typeof dog.notes === 'string' && dog.notes.includes('Available Soon');
        const isTrialAdoption = typeof dog.location === 'string' && dog.location.includes('Trial Adoption');
        return isAvailableSoon && !isTrialAdoption;
      });
    },
    staleTime: 1000 * 60 * 60 * 2
  });


  // Query for temporarily unlisted dogs: available in DB, not on website (not in latest_scraped_ids.json), not Trial Adoption
  const { data: temporarilyUnlistedDogs, isLoading: isLoadingUnlisted } = useQuery({
    queryKey: ['temporarilyUnlistedDogsDetails', 'live-v2'],
    queryFn: async () => {
      // Get current website IDs from server-side proxy (avoids browser CORS issues)
      let scrapedIds: number[] = [];
      const normalizeIds = (ids: unknown[]): number[] => (
        ids
          .map(id => Number(id))
          .filter(id => Number.isFinite(id))
      );

      try {
        const liveRes = await fetch('/api/current-website-dog-ids', { cache: 'no-store' });
        if (liveRes.ok) {
          const liveData = await liveRes.json();
          if (liveData && Array.isArray(liveData.ids)) {
            scrapedIds = normalizeIds(liveData.ids);
          }
        }
      } catch (err) {
        console.log('[TEMP UNLISTED] Server live ID fetch failed', err);
      }

      if (scrapedIds.length === 0) {
        console.warn('[TEMP UNLISTED] No live website IDs available. Returning no temporarily unlisted dogs to avoid false positives.');
        return [];
      }

      console.log('[TEMP UNLISTED] Website IDs count:', scrapedIds.length);
      console.log('[TEMP UNLISTED] First 10 website IDs:', scrapedIds.slice(0, 10));

      // Get all available dogs
      const { data: allAvailable, error: errorAvailable } = await supabase
        .from('dogs')
        .select('id, name, intake_date, created_at, updated_at, status, location')
        .eq('status', 'available')
        .eq('scraped', true);
      if (errorAvailable || !allAvailable) return [];

      console.log('[TEMP UNLISTED] Total available dogs:', allAvailable.length);

      // Exclude dogs on website and those in Trial Adoption
      const scrapedIdSet = new Set(scrapedIds);
      const filtered = allAvailable.filter(dog => {
        // Must have a non-empty location
        if (!dog.location || dog.location.trim() === '') {
          console.log(`[TEMP UNLISTED] Excluding ${dog.name} (ID: ${dog.id}) - empty location`);
          return false;
        }
        // Exclude Trial Adoption
        if (dog.location.includes('Trial Adoption')) {
          console.log(`[TEMP UNLISTED] Excluding ${dog.name} (ID: ${dog.id}) - Trial Adoption`);
          return false;
        }
        // Exclude dogs currently on website
        if (scrapedIdSet.has(Number(dog.id))) {
          console.log(`[TEMP UNLISTED] Excluding ${dog.name} (ID: ${dog.id}) - on website`);
          return false;
        }
        console.log(`[TEMP UNLISTED] Including ${dog.name} (ID: ${dog.id}) - location: ${dog.location}`);
        return true;
      });

      console.log('[TEMP UNLISTED] Filtered count:', filtered.length);
      console.log('[TEMP UNLISTED] Filtered dogs:', filtered.map(d => ({ id: d.id, name: d.name })));

      return filtered;
    },
    staleTime: 0,
    refetchOnMount: 'always',
    refetchOnWindowFocus: true
  });

  const [modalDog, setModalDog] = useState<Dog | null>(null);

  // Query for returned dogs
  const { data: returnedDogs, isLoading: isLoadingReturned } = useQuery({
    queryKey: ['returnedDogs'],
    queryFn: async () => {
      // Get all available dogs
      const { data: availableDogs, error: errorAvailable } = await supabase
        .from('dogs')
        .select('id, name, intake_date, created_at')
        .eq('status', 'available');
      if (errorAvailable || !availableDogs) return [];

      // Get all dog_history status_change events from adopted to available
      const { data: history, error: errorHistory } = await supabase
        .from('dog_history')
        .select('dog_id, old_value, new_value, event_time')
        .eq('event_type', 'status_change')
        .eq('old_value', 'adopted')
        .eq('new_value', 'available');
      if (errorHistory || !history) return [];

      // Only show available dogs whose most recent adopted→available status_change event is today (MST)
      const mstTimeZone = 'America/Denver';
      const todayMST = toZonedTime(new Date(), mstTimeZone);
      // Build a map of dog_id to most recent status_change event
      const recentReturnMap = new Map();
      for (const h of history) {
        if (!h.dog_id || !h.event_time) continue;
        const eventDate = parseUtcTimestamp(h.event_time);
        const eventMST = toZonedTime(eventDate, mstTimeZone);
        if (!recentReturnMap.has(h.dog_id) || eventMST > recentReturnMap.get(h.dog_id)) {
          recentReturnMap.set(h.dog_id, eventMST);
        }
      }
      return availableDogs.filter(dog => {
        const returnedDate = recentReturnMap.get(dog.id);
        return returnedDate && isSameDay(returnedDate, todayMST);
      });
    },
    staleTime: 1000 * 60 * 60 * 2
  });

  const { data: newDogsData, isLoading } = useQuery({
    queryKey: ['newDogs', availableSoonDogs?.map(d => d.id) ?? []],
    queryFn: async () => {
      // Get all available dogs present today
      const { data: dogsToday, error: errorToday } = await supabase
        .from('dogs')
        .select('id, name, intake_date, created_at, status, "AHNM-A"')
        .eq('status', 'available');
      if (errorToday || !dogsToday) {
        console.log('Error or no dogsToday:', errorToday, dogsToday);
        return { trueNew: [], lowAhnmReturning: [] };
      }

      // Get IDs of Available Soon dogs to exclude
      const availableSoonIds = (availableSoonDogs || []).map(d => d.id);

      // New dogs: available today and (created_at is today OR status changed from NULL to available today)
      const mstTimeZone = 'America/Denver';
      const todayMST = toZonedTime(new Date(), mstTimeZone);
      const todayStr = format(todayMST, 'yyyy-MM-dd');
      
      // Convert MST day boundaries to UTC for database query
      const startOfDayMST_Date = new Date(`${todayStr}T00:00:00-07:00`); // MST is UTC-7
      const endOfDayMST_Date = new Date(`${todayStr}T23:59:59.999-07:00`);
      
      console.log('[NEW DOGS] Date conversion:', { 
        todayStr, 
        startOfDayMST_Date: startOfDayMST_Date.toISOString(), 
        endOfDayMST_Date: endOfDayMST_Date.toISOString() 
      });
      
      // Get dogs that changed from NULL to available today
      // Handle both SQL null and string 'NULL' for old_value
      const { data: statusChanges, error: statusError } = await supabase
        .from('dog_history')
        .select('dog_id, event_time, old_value, new_value, event_type')
        .eq('event_type', 'status_change')
        .eq('new_value', 'available')
        .or('old_value.is.null,old_value.eq.NULL')
        .gte('event_time', startOfDayMST_Date.toISOString())
        .lte('event_time', endOfDayMST_Date.toISOString());
      
      console.log('[NEW DOGS] Status change query result:', { 
        statusChanges, 
        statusError,
        queryParams: {
          event_type: 'status_change',
          old_value: 'NULL or null',
          new_value: 'available',
          startTime: startOfDayMST_Date.toISOString(),
          endTime: endOfDayMST_Date.toISOString()
        }
      });
      
      const statusChangeIds = new Set((statusChanges || []).map(sc => sc.dog_id));
      
      console.log('[NEW DOGS] Bean check:', {
        beanId: 212870363,
        isInStatusChanges: statusChangeIds.has(212870363),
        allStatusChangeIds: Array.from(statusChangeIds)
      });
      
      const filtered = dogsToday.filter(dog => {
        if (availableSoonIds.includes(dog.id)) {
          if (dog.id === 212870363) console.log('[NEW DOGS] Bean excluded: in Available Soon');
          return false;
        }
        
        // Include if status changed from NULL to available today
        if (statusChangeIds.has(dog.id)) {
          if (dog.id === 212870363) console.log('[NEW DOGS] Bean INCLUDED via status change');
          return true;
        }
        
        // Include if created_at is today
        if (!dog.created_at) return false;
        try {
          const createdDate = parseUtcTimestamp(dog.created_at);
          const createdMST = toZonedTime(createdDate, mstTimeZone);
          const sameDay = isSameDay(createdMST, todayMST);
          console.log('[NEW DOGS DEBUG]', {
            id: dog.id,
            name: dog.name,
            created_at: dog.created_at,
            createdDate: createdDate.toString(),
            createdMST: createdMST.toString(),
            todayMST: todayMST.toString(),
            sameDay,
            statusChanged: statusChangeIds.has(dog.id)
          });
          return sameDay;
        } catch (e) {
          console.log('[NEW DOGS DEBUG] parse error:', e, dog.id, dog.created_at);
          return false;
        }
      });
      console.log('dogsToday:', dogsToday);
      console.log('availableSoonIds:', availableSoonIds);
      console.log('statusChangeIds:', Array.from(statusChangeIds));
      console.log('newDogs (filtered):', filtered);

      // Dogs whose AHNM-A number already existed before today predate the database
      // and are really returns, not new intakes, even though no adopted->available
      // dog_history event exists to detect that the normal way. Scoped to the same
      // "today" window as everything else here: they should only ever appear as
      // Returned on the day they're first scraped as available.
      //
      // "Already existed" is judged against the shelter-wide max AHNM-A among every
      // OTHER dog (any status), excluding today's candidates themselves — otherwise
      // whichever candidate happens to hold the single highest number today would be
      // compared against a ceiling that includes itself and could never exceed it.
      //
      // That exclusion can't be limited to `filtered` (status='available' dogs from
      // today), though: a same-day intake batch often contains siblings that haven't
      // reached 'available' yet (status null/adopted/etc.), and one of those can hold
      // a HIGHER AHNM-A number than a sibling that's already available. If that
      // higher number weren't also excluded, it would inflate the ceiling past the
      // available sibling's own number and wrongly flag it as returning. So any dog
      // created today is excluded from the ceiling regardless of its current status.
      const filteredIdSet = new Set(filtered.map(dog => dog.id));
      let maxKnownAhnmA = 0;
      {
        const pageSize = 1000;
        let from = 0;
        while (true) {
          const { data: page, error: ahnmError } = await supabase
            .from('dogs')
            .select('id, "AHNM-A", created_at')
            .range(from, from + pageSize - 1);
          if (ahnmError || !page || page.length === 0) break;
          for (const row of page) {
            const value = row['AHNM-A'];
            if (typeof value !== 'number') continue;
            if (filteredIdSet.has(row.id)) continue;
            let createdToday = false;
            if (row.created_at) {
              try {
                createdToday = isSameDay(toZonedTime(parseUtcTimestamp(row.created_at), mstTimeZone), todayMST);
              } catch {
                createdToday = false;
              }
            }
            if (createdToday) continue;
            if (value > maxKnownAhnmA) {
              maxKnownAhnmA = value;
            }
          }
          if (page.length < pageSize) break;
          from += pageSize;
        }
      }

      // A dog with a logged Available Soon (null) -> available change today already
      // had a row in the database with a non-adopted status -- conclusive proof
      // it's a known new/incoming dog (e.g. a foster puppy entered manually ahead
      // of its website listing), never an old-adoption return, regardless of what
      // its AHNM-A number happens to be. Only dogs with no such logged transition
      // (i.e. no prior row at all) are judged by the AHNM-A heuristic.
      const trueNew = filtered.filter(dog => statusChangeIds.has(dog.id) || !isReturningAhnmA(dog['AHNM-A'], maxKnownAhnmA));
      const lowAhnmReturning = filtered.filter(dog => !statusChangeIds.has(dog.id) && isReturningAhnmA(dog['AHNM-A'], maxKnownAhnmA));
      return { trueNew, lowAhnmReturning };
    },
    staleTime: 1000 * 60 * 60 * 2 // 2 hours
  });

  const newDogs = newDogsData?.trueNew;

  // Combine the history-detected returns with the low-AHNM-A ones; dedup by id in
  // case a dog is ever picked up by both checks.
  const allReturnedDogs = Array.from(
    new Map(
      [...(returnedDogs ?? []), ...(newDogsData?.lowAhnmReturning ?? [])].map(dog => [dog.id, dog])
    ).values()
  );
  const isLoadingAnyReturned = isLoadingReturned || isLoading;

  return (
    <div className="border border-[#ccc] p-4 rounded bg-[#fafafa]">
      <div className="flex items-center justify-between mt-[10px]">
        <h2 className="m-0 text-left text-lg font-semibold" style={{ marginLeft: '4px' }}>Recent Pupdates</h2>
      </div>
      <div style={{ paddingLeft: '4px' }}>
        <div style={{ height: '0.5em' }} />
        <p className="text-base mb-6">This tab shows recent changes in dog status and availability.</p>
        <div style={{ height: '1.5em' }} />
        {/* ...existing code... */}
        <div className="mb-8">
          <h3 className="text-md font-bold mb-2" style={{ marginLeft: '0.5em' }}>New Dogs</h3>
          <div style={{ height: '0.6em' }} />
          <p className="text-sm mb-4" style={{ marginLeft: '0.5em' }}><em>We're new and making our debut!!</em></p>
          <div style={{ height: '0.6em' }} />
          {isLoading && <div>Loading new dogs...</div>}
          {!isLoading && newDogs && newDogs.length > 0 && (
            <div style={{ marginLeft: '0.5em' }}>
              {sortDogsByName(newDogs).map(dog => (
                <React.Fragment key={dog.id}>
                  <span
                    className="text-[#2a5db0] cursor-pointer font-bold"
                    style={{ fontWeight: 700, display: 'inline-block', marginBottom: '0.5em' }}
                    onClick={() => setModalDog(dog)}
                  >
                    {dog.name}
                  </span>
                  <br />
                </React.Fragment>
              ))}
            </div>
          )}
          {!isLoading && newDogs && newDogs.length === 0 && (
            <div style={{ marginLeft: '0.6em', color: '#888', marginTop: '0.05em', marginBottom: '1.2em' }}>No new dogs today.</div>
          )}
        </div>
        <div style={{ height: '1em' }} />
        {/* Adopted/Reclaimed Dogs Section */}
        <div className="mb-8">
          <h3 className="text-md font-bold mb-2" style={{ marginLeft: '0.5em' }}>Adopted/Reclaimed Dogs</h3>
          <div style={{ height: '0.6em' }} />
          <p className="text-sm mb-4" style={{ marginLeft: '0.5em' }}><em>We've been adopted!!!</em></p>
          <div style={{ height: '0.6em' }} />
          {/* Query for dogs adopted today */}
          <AdoptedTodayDogs setModalDog={setModalDog} />
        </div>
        {/* Patch: Remove dogs with status 'unknown' or 'pending_review' from Adopted/Reclaimed category */}
        {/* If AdoptedTodayDogs is a component, update its query to exclude these statuses. If it's inline, update the query logic similarly. */}

        <div style={{ height: '1em' }} />

        {/* Trial Adoptions Section */}
        <div className="mb-8">
          <h3 className="text-md font-bold mb-2" style={{ marginLeft: '0.5em' }}>Trial Adoptions</h3>
          <div style={{ height: '0.6em' }} />
          <p className="text-sm mb-4" style={{ marginLeft: '0.5em' }}><em>We're checking out a potential new home and evaluating the quality of the treats and toys.</em></p>
          <div style={{ height: '0.6em' }} />
          <TrialAdoptionsDogs setModalDog={setModalDog} />
        </div>

        <div style={{ height: '1em' }} />

        {/* Returned Dogs Section */}
        <div className="mb-8">
          <h3 className="text-md font-bold mb-2" style={{ marginLeft: '0.5em' }}>Returned Dogs</h3>
          <div style={{ height: '0.6em' }} />
          <p className="text-sm mb-4" style={{ marginLeft: '0.5em' }}><em>We're back!</em></p>
          <div style={{ height: '0.6em' }} />
          {isLoadingAnyReturned && <div>Loading returned dogs...</div>}
          {!isLoadingAnyReturned && allReturnedDogs.length > 0 && (
            <div style={{ marginLeft: '0.5em', marginBottom: '1.2em'}}>
              {sortDogsByName(allReturnedDogs).map(dog => (
                <React.Fragment key={dog.id}>
                  <span
                    className="text-[#2a5db0] cursor-pointer font-bold"
                    style={{ fontWeight: 700, display: 'inline-block', marginBottom: '0.5em' }}
                    onClick={() => setModalDog(dog)}
                  >
                    {dog.name}
                  </span>
                  <br />
                </React.Fragment>
              ))}
            </div>
          )}

          {!isLoadingAnyReturned && allReturnedDogs.length === 0 && (
            <div style={{ marginLeft: 'calc(1.4em - 12px)', color: '#888', marginTop: '0.3em', marginBottom: '1.2em' }}>No returned dogs today.</div>
          )}
        </div>

        <div style={{ height: '1em' }} />

        {/* Available but Temporarily Unlisted Section */}
        <div className="mb-8">
          <h3 className="text-md font-bold mb-2" style={{ marginLeft: '0.5em' }}>Available but Temporarily Unlisted</h3>
          <div style={{ height: '0.6em' }} />
          <p className="text-sm mb-4" style={{ marginLeft: '0.5em' }}><em>We're taking a short break but we'll be back soon!</em></p>
          <div style={{ height: '0.6em' }} />
          {isLoadingUnlisted && <div>Loading temporarily unlisted dogs...</div>}
          {!isLoadingUnlisted && temporarilyUnlistedDogs && temporarilyUnlistedDogs.length > 0 && (
            <div style={{ marginLeft: 'calc(0.5em - 8px)', marginBottom: '1.2em', paddingLeft: '0.5em' }}>
              {sortDogsByName(temporarilyUnlistedDogs).map(dog => (
                <React.Fragment key={dog.id}>
                  <span
                    className="text-[#2a5db0] cursor-pointer font-bold"
                    style={{ fontWeight: 700, display: 'inline-block', marginBottom: '0.5em' }}
                    onClick={() => setModalDog(dog)}
                  >
                    {dog.name}
                  </span>
                  <br />
                </React.Fragment>
              ))}
            </div>
          )}
          {!isLoadingUnlisted && temporarilyUnlistedDogs && temporarilyUnlistedDogs.length === 0 && (
            <div style={{ marginLeft: '1.5em', color: '#888', marginTop: '0.3em', marginBottom: '1.2em' }}>No temporarily unlisted dogs today.</div>
          )}
        </div>

        <div style={{ height: '1em' }} />

        {/* Available Soon Section (moved last) */}
        <div className="mb-8">
          <h3 className="text-md font-bold mb-2" style={{ marginLeft: '0.5em' }}>Available Soon</h3>
          <div style={{ height: '0.6em' }} />
          <p className="text-sm mb-4" style={{ marginLeft: '0.5em' }}><em>We're settling in and getting ready for our close-ups!</em></p>
          <div style={{ height: '0.6em' }} />
          {isLoadingAvailableSoon && <div>Loading available soon dogs...</div>}
          {!isLoadingAvailableSoon && availableSoonDogs && availableSoonDogs.length > 0 && (
            <div style={{ marginLeft: 'calc(0.5em - 5px)', paddingLeft: '0.5em' }}>
              {sortDogsByName(availableSoonDogs)
                .map(dog => (
                  <React.Fragment key={dog.id}>
                    <span
                      className="text-[#2a5db0] cursor-pointer font-bold"
                      style={{ fontWeight: 700, display: 'inline-block', marginBottom: '0.5em' }}
                      onClick={() => setModalDog(dog)}
                    >
                      {dog.name}
                    </span>
                    <br />
                  </React.Fragment>
                ))}
            </div>
          )}
          {!isLoadingAvailableSoon && availableSoonDogs && availableSoonDogs.length === 0 && (
            <div style={{ marginLeft: '1.5em', color: '#888', marginTop: '0.05em', marginBottom: '1.2em' }}>No dogs in this category.</div>
          )}
        </div>

        {/* Modal for dog info */}
        {modalDog && (
          <div 
            onClick={() => setModalDog(null)}
            style={{
              position: 'fixed',
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              zIndex: 50,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: 'rgba(0, 0, 0, 0.5)',
              padding: '1rem'
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              style={{
                backgroundColor: 'white',
                borderRadius: '0.5rem',
                boxShadow: '0 10px 40px rgba(0,0,0,0.2)',
                position: 'relative',
                width: '100%',
                height: '100%',
                maxWidth: '800px',
                maxHeight: '90vh',
                display: 'flex',
                flexDirection: 'column'
              }}
            >
              <button
                onClick={() => setModalDog(null)}
                aria-label="Close"
                style={{
                  position: 'absolute',
                  top: 8,
                  right: 8,
                  width: 36,
                  height: 36,
                  fontSize: 24,
                  border: 'none',
                  cursor: 'pointer',
                  zIndex: 10,
                  backgroundColor: 'white',
                  borderRadius: '50%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  boxShadow: '0 2px 4px rgba(0,0,0,0.2)',
                  color: '#6b7280'
                }}
              >
                ×
              </button>
              <iframe
                src={`https://new.shelterluv.com/embed/animal/${modalDog.id}`}
                title={modalDog.name}
                style={{ 
                  border: 'none',
                  width: '100%',
                  height: '100%',
                  borderRadius: '0.5rem'
                }}
                allowFullScreen
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// Helper component for adopted today dogs
type SetModalDog = (dog: any) => void;
interface AdoptedTodayDogsProps {
  setModalDog: SetModalDog;
}
function AdoptedTodayDogs({ setModalDog }: AdoptedTodayDogsProps) {
  // Get today's date as YYYY-MM-DD (local system date)
  const todayStr = format(new Date(), 'yyyy-MM-dd');
  const { data: adoptedToday, isLoading } = useQuery({
    queryKey: ['adoptedToday', todayStr],
    queryFn: async () => {
      // Get all dogs with adopted_date set (adopted). This filter only excludes
      // two statuses, so it matches nearly the whole table -- must paginate past
      // PostgREST's 1000-row default cap or recently-adopted dogs with high IDs
      // (sorted past row 1000 with no explicit order) silently get missed.
      const { data: dogs, error } = await fetchAllRows((from, to) =>
        supabase
          .from('dogs')
          .select('id, name, adopted_date, status')
          .not('adopted_date', 'is', null)
          .not('status', 'in', '(pending_review,unknown)')
          .range(from, to)
      );
      if (error || !dogs) {
        return [];
      }
      // Deduplicate by dog id and filter by MST date
      const seen = new Set();
      const filtered = dogs.filter(dog => {
        if (!dog.adopted_date) return false;
        // Direct string comparison, no conversion
        const adoptedDateStr = dog.adopted_date.slice(0, 10);
        if (seen.has(dog.id) || adoptedDateStr !== todayStr) return false;
        seen.add(dog.id);
        return true;
      });
      return filtered;
    },
    staleTime: 1000 * 60 * 60 * 2,
  });
  if (isLoading) return <div>Loading adopted dogs...</div>;
  if (!adoptedToday || adoptedToday.length === 0) return (
    <div style={{ marginLeft: '0.6em', color: '#888', marginTop: '0.3em' }}>No adoptions today.</div>
  );
  return (
    <div style={{ marginLeft: 'calc(1.5em - 12px)' }}>
      {sortDogsByName(adoptedToday).map(dog => (
        <React.Fragment key={`${dog.id}-${dog.adopted_date}`}>
          <span
            className="text-[#2a5db0] cursor-pointer font-bold"
            style={{ fontWeight: 700, display: 'inline-block', marginBottom: '0.5em' }}
            onClick={() => setModalDog(dog)}
          >
            {dog.name}
          </span>
          <br />
        </React.Fragment>
      ))}
    </div>
  );
  }

// Helper component for trial adoptions dogs
interface TrialAdoptionsDogsProps {
  setModalDog: SetModalDog;
}
function TrialAdoptionsDogs({ setModalDog }: TrialAdoptionsDogsProps) {
  const { data: trialDogs, isLoading } = useQuery({
    queryKey: ['trialAdoptions'],
    queryFn: async () => {
      // Get all dogs with status 'available' OR status null and 'Trial Adoption' in location
      const { data: trialAdoptionDogs, error: errorTrial } = await supabase
        .from('dogs')
        .select('id, name, intake_date, created_at, location, status')
        .or('status.eq.available,status.is.null')
        .ilike('location', '%Trial Adoption%');
      if (errorTrial || !trialAdoptionDogs) return [];
      if (trialAdoptionDogs.length === 0) return [];

      // Look up when each dog's current trial adoption actually started, via the
      // location_change event that moved it into a Trial Adoption location. This avoids
      // dogs.updated_at, which only refreshes for dogs still present in the live scraped
      // listing (Trial Adoption dogs are hidden from that listing, so it goes stale).
      const dogIds = trialAdoptionDogs.map(d => d.id);
      const { data: history, error: errorHistory } = await supabase
        .from('dog_history')
        .select('dog_id, new_value, event_time')
        .in('dog_id', dogIds)
        .eq('event_type', 'location_change')
        .ilike('new_value', '%Trial Adoption%');

      const trialStartMap = new Map<number, Date>();
      if (!errorHistory && history) {
        for (const h of history) {
          if (!h.dog_id || !h.event_time) continue;
          const eventDate = parseUtcTimestamp(h.event_time);
          const existing = trialStartMap.get(h.dog_id);
          if (!existing || eventDate > existing) {
            trialStartMap.set(h.dog_id, eventDate);
          }
        }
      }

      return trialAdoptionDogs.map(dog => ({
        ...dog,
        trialStartDate: trialStartMap.get(dog.id) ?? null
      }));
    },
    staleTime: 1000 * 60 * 60 * 2
  });
  if (isLoading) return <div>Loading trial adoptions...</div>;
  if (!trialDogs || trialDogs.length === 0) return (
    <div style={{ marginLeft: '1.5em', color: '#888', marginTop: '0.05em', marginBottom: '1.2em' }}>No trial adoptions today.</div>
  );
  return (
    <div style={{ marginLeft: '0.5em', marginBottom: '1.2em' }}>
      {sortDogsByName(trialDogs).map(dog => (
        <div key={dog.id} style={{ display: 'flex', alignItems: 'baseline', marginBottom: '0.5em' }}>
          <span
            className="text-[#2a5db0] cursor-pointer font-bold"
            style={{ fontWeight: 700, display: 'inline-block', minWidth: '9em' }}
            onClick={() => setModalDog(dog)}
          >
            {dog.name}
          </span>
          {dog.trialStartDate && (
            <span style={{ color: '#888' }}>
              {format(toZonedTime(dog.trialStartDate, 'America/Denver'), 'MM-dd-yyyy')}
            </span>
          )}
        </div>
      ))}
    </div>
  );
}
