"use client";

import { useEffect, useState } from 'react';
import { supabase, fetchAllRows } from '../lib/supabaseClient';
import { DogEditForm } from '../components/DogEditForm';

type Dog = {
  id: number | null;
  name: string;
  origin: string;
  latitude: string | null;
  longitude: string | null;
  bite_quarantine: number;
  returned: number;
  notes: string;
  status: string | null;
  'AHNM-A'?: string;
};

function AdminPage() {
  const [dogs, setDogs] = useState<Dog[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [editDog, setEditDog] = useState<Dog | null>(null);
  const [user, setUser] = useState<any>(null);
  const [loginError, setLoginError] = useState<string>('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [letterGroup, setLetterGroup] = useState('A-E');

  useEffect(() => {
    // Use async/await for getSession
    async function checkSession() {
      const { data, error } = await supabase.auth.getSession();
      const session = data?.session;
      if (session && session.user) {
        setUser(session.user);
        fetchDogs();
      } else {
        const { data: userData } = await supabase.auth.getUser();
        setUser(userData?.user ?? null);
        if (userData?.user) fetchDogs();
      }
    }
    checkSession();
    async function fetchDogs() {
      setLoading(true);
      const { data, error } = await fetchAllRows((from, to) =>
        supabase.from('dogs').select('*').order('id', { ascending: true }).range(from, to)
      );
      if (error) {
        alert('Error fetching dogs: ' + (error as Error).message);
      } else {
        setDogs(data as Dog[]);
      }
      setLoading(false);
    }
  }, []);
  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setLoginError('');
    const { error, data } = await supabase.auth.signInWithPassword({ email, password });
    if (error) {
      setLoginError(error.message);
    } else if (data && data.user) {
      setUser(data.user);
      // Fetch dogs after login
      const { data: dogsData } = await fetchAllRows((from, to) =>
        supabase.from('dogs').select('*').order('id', { ascending: true }).range(from, to)
      );
      setDogs(dogsData as Dog[]);
    }
  }

  function handleSelectDog(id: number | null) {
    const dog = dogs.find((d) => d.id === id);
    setEditDog(dog ?? null);
  }

  async function handleSave(updatedFields: Partial<Dog>) {
    if (!editDog) return;
    let error, data;
    const mergedData = { ...editDog, ...updatedFields };
    // Prepare data for DB: convert empty string latitude/longitude to null
    const dbData = {
      ...mergedData,
      latitude: mergedData.latitude === '' || mergedData.latitude == null ? null : mergedData.latitude,
      longitude: mergedData.longitude === '' || mergedData.longitude == null ? null : mergedData.longitude,
    };
    const isNewDog = !editDog.id || editDog.id === 0 || editDog.id === null;
    if (isNewDog) {
      // Add new dog
      // If user provided an ID, use it; otherwise remove id field for auto-generation
      const hasValidId = dbData.id && dbData.id !== 0 && dbData.id !== null;
      if (!hasValidId) {
        const { id, ...fields } = dbData;
        ({ error, data } = await supabase
          .from('dogs')
          .insert([fields]));
      } else {
        // User provided a specific ID
        ({ error, data } = await supabase
          .from('dogs')
          .insert([dbData]));
      }
      if (!error) alert('Dog added!');
    } else {
      // Update existing dog
      const { id, ...fields } = dbData;
      ({ error, data } = await supabase
        .from('dogs')
        .update(fields)
        .eq('id', id));
      if (!error) alert('Dog updated!');
    }
    if (error) {
      // Throw error so DogEditForm can display and persist form
      throw new Error(error.message);
    } else {
      // Refresh dog list
      const { data } = await fetchAllRows((from, to) =>
        supabase.from('dogs').select('*').order('id', { ascending: true }).range(from, to)
      );
      setDogs(data as Dog[]);
      setEditDog(null);
    }
  }

  function handleCancel() {
    setEditDog(null);
  }

  if (!user) {
    return (
      <div style={{ maxWidth: 400, margin: '20px auto', padding: '16px', border: '1px solid #ccc', borderRadius: 8, background: '#fafafa' }}>
        <h2 style={{ fontSize: '1.5rem', marginBottom: '1rem' }}>Admin Login</h2>
        <form onSubmit={handleLogin} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <label style={{ fontSize: '0.95rem' }}>
            Email
            <input type="email" value={email} onChange={e => setEmail(e.target.value)} required style={{ width: '100%', padding: 8, marginTop: 4, fontSize: '16px', boxSizing: 'border-box' }} />
          </label>
          <label style={{ fontSize: '0.95rem' }}>
            Password
            <input type="password" value={password} onChange={e => setPassword(e.target.value)} required style={{ width: '100%', padding: 8, marginTop: 4, fontSize: '16px', boxSizing: 'border-box' }} />
          </label>
          <button type="submit" style={{ padding: '10px 0', background: '#2a5db0', color: '#fff', border: 'none', borderRadius: 4, fontWeight: 700, fontSize: '16px' }}>Log In</button>
          {loginError && <div style={{ color: 'red', marginTop: 8, fontSize: '0.9rem' }}>{loginError}</div>}
        </form>
      </div>
    );
  }
  return (
    <>
      <div style={{ 
        maxWidth: '1400px', 
        margin: '0 auto', 
        padding: '16px'
      }}>
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 16 }}>
          <button
            onClick={async () => {
              await supabase.auth.signOut();
              setUser(null);
              setDogs([]);
              setEditDog(null);
            }}
            style={{
              fontWeight: 700,
              color: '#2a5db0',
              background: '#fff',
              border: '2px solid #2a5db0',
              borderRadius: 6,
              padding: '8px 24px',
              fontSize: 16,
              cursor: 'pointer',
              boxShadow: '0 1px 4px rgba(42,93,176,0.08)'
            }}
          >
            Log Out
          </button>
        </div>

        {/* Dog edit form - appears at top when dog is selected */}
        {editDog && (
          <div style={{ 
            marginBottom: 32,
            padding: 24,
            background: '#f8fafc',
            borderRadius: 8,
            boxShadow: '0 2px 8px rgba(0,0,0,0.08)',
            border: '2px solid #2a5db0'
          }}>
            <h3 style={{ 
              fontSize: '1.25rem', 
              fontWeight: 700, 
              marginBottom: 16, 
              color: '#2a5db0'
            }}>
              {(!editDog.id || editDog.id === 0 || editDog.id === null) ? 'Add New Dog' : `Editing: ${editDog.name}`}
            </h3>
            <DogEditForm dog={editDog} onSave={handleSave} onCancel={handleCancel} />
          </div>
        )}

        {/* Dog list and controls */}
        <div>
          {!editDog && (
            <div style={{ 
              padding: '12px 16px', 
              background: '#e8f4fd', 
              border: '1px solid #2a5db0', 
              borderRadius: 6, 
              marginBottom: 16,
              fontSize: '0.95rem',
              color: '#1a4d8f'
            }}>
              <strong>📝 Instructions:</strong> Click a dog's name below to edit, or click "+ Add New Dog" to add a new entry.
            </div>
          )}
          <h2 style={{ fontSize: '1.375rem', fontWeight: 700, marginBottom: 16 }}>Currently Available Dogs</h2>
          <div style={{ marginBottom: 16, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {['A-E', 'F-J', 'K-O', 'P-S', 'T-Z'].map(group => (
              <button
                key={group}
                onClick={() => setLetterGroup(group)}
                style={{
                  fontWeight: 700,
                  color: letterGroup === group ? '#fff' : '#2a5db0',
                  background: letterGroup === group ? '#2a5db0' : '#fff',
                  border: '1px solid #2a5db0',
                  borderRadius: 4,
                  padding: '4px 12px',
                  cursor: 'pointer',
                  outline: 'none',
                  transition: 'background 0.2s, color 0.2s',
                }}
              >
                {group}
              </button>
            ))}
          </div>
          <ul style={{ 
            listStyle: 'none', 
            padding: 16, 
            margin: '0 0 16px 0', 
            fontSize: 18, 
            fontWeight: 500,
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))',
            gap: '8px',
            maxHeight: '400px',
            overflowY: 'auto',
            border: '1px solid #e5e5e5',
            borderRadius: 6,
            background: '#fafafa'
          }}>
            {[...dogs]
              .filter(dog => dog.status === 'available' || dog.status == null)
              .filter(dog => {
                if (!letterGroup) return true;
                const first = dog.name[0]?.toUpperCase() || '';
                if (letterGroup === 'A-E') return first >= 'A' && first <= 'E';
                if (letterGroup === 'F-J') return first >= 'F' && first <= 'J';
                if (letterGroup === 'K-O') return first >= 'K' && first <= 'O';
                if (letterGroup === 'P-S') return first >= 'P' && first <= 'S';
                if (letterGroup === 'T-Z') return first >= 'T' && first <= 'Z';
                return true;
              })
              .sort((a, b) => a.name.localeCompare(b.name))
              .map((dog) => (
                <li key={dog.id}>
                  <a
                    href="#"
                    onClick={e => { 
                      e.preventDefault(); 
                      handleSelectDog(dog.id); 
                      window.scrollTo({ top: 0, behavior: 'smooth' }); 
                    }}
                    style={{ 
                      color: '#2a5db0', 
                      fontWeight: 700, 
                      textDecoration: 'none', 
                      cursor: 'pointer', 
                      background: 'none', 
                      border: 'none', 
                      padding: 0,
                      fontSize: '0.95rem'
                    }}
                  >
                    {dog.name}
                  </a>
                </li>
              ))}
          </ul>
          <button
            onClick={() => {
              // Create a new dog with all available fields
              setEditDog({
                id: null,
                url: '',
                'AHNM-A': '',
                name: '',
                location: '',
                status: null,
                origin: '',
                latitude: null,
                longitude: null,
                bite_quarantine: 0,
                returned: 0,
                notes: '',
                intake_date: '',
                birthdate: '',
                adopted_date: '',
                length_of_stay_days: 0,
                age_group: '',
                breed: '',
                secondary_breed: '',
                weight_group: '',
                color: '',
                scraped: false,
                verified_adoption: 0,
              } as any);
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            style={{
              fontWeight: 700,
              color: '#fff',
              background: '#2a5db0',
              border: 'none',
              borderRadius: 6,
              padding: '10px 20px',
              fontSize: 16,
              cursor: 'pointer',
              boxShadow: '0 1px 4px rgba(42,93,176,0.08)'
            }}
          >
            + Add New Dog
          </button>
        </div>
      </div>
    </>
  );
}

export default AdminPage;
