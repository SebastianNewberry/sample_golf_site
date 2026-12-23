import "server-only";

import { google, calendar_v3, people_v1 } from 'googleapis';
import { Credentials } from 'google-auth-library';
import { Resource } from 'sst';

// Google OAuth2 configuration
const GOOGLE_CLIENT_ID = Resource.GOOGLE_CLIENT_ID.value;
const GOOGLE_CLIENT_SECRET = Resource.GOOGLE_CLIENT_SECRET.value;
const REDIRECT_URI = `${Resource.NEXT_PUBLIC_APP_URL.value || 'http://localhost:3000'}/api/auth/google`;

if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET) {
    console.warn('Google Calendar credentials not found in environment variables');
}

function createOAuthClient() {
    return new google.auth.OAuth2(
        GOOGLE_CLIENT_ID,
        GOOGLE_CLIENT_SECRET,
        REDIRECT_URI
    );
}

// Get authorization URL for Google Calendar access
export function getAuthUrl(state?: string): string {
    const scopes = [
        'https://www.googleapis.com/auth/calendar',
        'https://www.googleapis.com/auth/calendar.events',
        'https://www.googleapis.com/auth/contacts'
    ];

    const client = createOAuthClient();
    return client.generateAuthUrl({
        access_type: 'offline',
        scope: scopes,
        prompt: 'consent',
        state
    });
}

// Exchange authorization code for tokens
export async function getTokens(code: string): Promise<Credentials> {
    try {
        const client = createOAuthClient();
        const { tokens } = await client.getToken(code);
        return tokens;
    } catch (error) {
        console.error('Error getting Google tokens:', error);
        throw new Error('Failed to get Google tokens');
    }
}

// Create authenticated calendar client
export function createCalendarClient(
    accessToken: string,
    refreshToken?: string,
    onTokens?: (tokens: Credentials) => void | Promise<void>
): calendar_v3.Calendar {
    const auth = createOAuthClient();

    auth.setCredentials({
        access_token: accessToken,
        refresh_token: refreshToken
    });

    if (onTokens) {
        auth.on('tokens', (tokens) => {
            Promise.resolve(onTokens(tokens)).catch((err) => {
                console.error('Failed to persist refreshed Google tokens:', err);
            });
        });
    }

    return google.calendar({ version: 'v3', auth });
}

// Get user's calendar list
export async function getCalendars(accessToken: string, refreshToken?: string): Promise<calendar_v3.Schema$CalendarListEntry[]> {
    try {
        const calendar = createCalendarClient(accessToken, refreshToken);
        const response = await calendar.calendarList.list();
        return response.data.items || [];
    } catch (error) {
        console.error('Error getting calendars:', error);
        throw new Error('Failed to get calendars');
    }
}

// Create a calendar event for a program session (idempotent on deterministic event IDs)
export async function createEvent(
    accessToken: string,
    refreshToken: string | undefined,
    calendarId: string,
    eventData: calendar_v3.Schema$Event,
    onTokens?: (tokens: Credentials) => void | Promise<void>
) {
    try {
        const calendar = createCalendarClient(accessToken, refreshToken, onTokens);
        const response = await calendar.events.insert({
            calendarId,
            requestBody: eventData,
        });
        return response.data;
    } catch (error: unknown) {
        const errCode =
            typeof error === 'object' && error !== null
                ? (error as { code?: number; status?: number }).code ??
                  (error as { status?: number }).status
                : undefined;
        if (errCode === 409 && eventData.id) {
            try {
                const calendar = createCalendarClient(accessToken, refreshToken, onTokens);
                const existing = await calendar.events.get({
                    calendarId,
                    eventId: eventData.id,
                });
                if (existing.data.status === 'cancelled') {
                    // Tombstoned ID cannot be inserted again; restore/update it as confirmed
                    const restored = await calendar.events.update({
                        calendarId,
                        eventId: eventData.id,
                        requestBody: {
                            ...eventData,
                            status: 'confirmed',
                        },
                    });
                    return restored.data;
                }
                const updated = await calendar.events.update({
                    calendarId,
                    eventId: eventData.id,
                    requestBody: eventData,
                });
                return updated.data;
            } catch (recoveryError) {
                console.error('Error recovering 409 calendar event:', recoveryError);
                throw new Error('Failed to recover existing calendar event');
            }
        }
        console.error('Error creating calendar event:', error);
        throw new Error('Failed to create calendar event');
    }
}

// Read only the description of an existing calendar event (used to preserve Instructor Comments before patching)
export async function getEventDescription(
    accessToken: string,
    refreshToken: string | undefined,
    calendarId: string,
    eventId: string,
    onTokens?: (tokens: Credentials) => void | Promise<void>
): Promise<string | null> {
    try {
        const calendar = createCalendarClient(accessToken, refreshToken, onTokens);
        const response = await calendar.events.get({
            calendarId,
            eventId,
            fields: 'description',
        });
        return response.data.description ?? null;
    } catch (error) {
        const errCode =
            typeof error === 'object' && error !== null
                ? (error as { code?: number; status?: number }).code ??
                  (error as { status?: number }).status
                : undefined;
        if (errCode !== 404 && errCode !== 410) {
            console.warn(`Error reading Google Calendar event description (${eventId}):`, error);
        }
        return null;
    }
}

// Update an existing calendar event
export async function updateEvent(
    accessToken: string,
    refreshToken: string | undefined,
    calendarId: string,
    eventId: string,
    eventData: calendar_v3.Schema$Event,
    onTokens?: (tokens: Credentials) => void | Promise<void>
) {
    try {
        const calendar = createCalendarClient(accessToken, refreshToken, onTokens);
        const response = await calendar.events.patch({
            calendarId,
            eventId,
            requestBody: eventData
        });
        return response.data;
    } catch (error) {
        console.error('Error updating calendar event:', error);
        throw new Error('Failed to update calendar event');
    }
}

// Delete a calendar event
export async function deleteEvent(
    accessToken: string,
    refreshToken: string | undefined,
    calendarId: string,
    eventId: string,
    onTokens?: (tokens: Credentials) => void | Promise<void>
) {
    try {
        const calendar = createCalendarClient(accessToken, refreshToken, onTokens);
        await calendar.events.delete({
            calendarId,
            eventId
        });
        return true;
    } catch (error) {
        console.error('Error deleting calendar event:', error);
        throw new Error('Failed to delete calendar event');
    }
}

// Get events from a calendar within a date range (paginated)
export async function getEvents(
    accessToken: string,
    refreshToken: string | undefined,
    calendarId: string,
    timeMin: string,
    timeMax: string,
    showDeleted: boolean = false,
    onTokens?: (tokens: Credentials) => void | Promise<void>
) {
    try {
        const calendar = createCalendarClient(accessToken, refreshToken, onTokens);
        const allItems: calendar_v3.Schema$Event[] = [];
        let pageToken: string | undefined;

        do {
            const response = await calendar.events.list({
                calendarId,
                timeMin,
                timeMax,
                singleEvents: true,
                orderBy: 'startTime',
                showDeleted,
                maxResults: 2500,
                pageToken,
            });
            if (response.data.items) {
                allItems.push(...response.data.items);
            }
            pageToken = response.data.nextPageToken ?? undefined;
        } while (pageToken);

        return allItems;
    } catch (error) {
        console.error('Error getting calendar events:', error);
        throw new Error('Failed to get calendar events');
    }
}

// Refresh access token
export async function refreshAccessToken(refreshToken: string) {
    try {
        const client = createOAuthClient();
        client.setCredentials({
            refresh_token: refreshToken
        });

        const { credentials } = await client.refreshAccessToken();
        return credentials;
    } catch (error) {
        console.error('Error refreshing access token:', error);
        throw new Error('Failed to refresh access token');
    }
}

// Create authenticated people client
export function createPeopleClient(
    accessToken: string,
    refreshToken?: string,
    onTokens?: (tokens: { access_token?: string | null; refresh_token?: string | null }) => void | Promise<void>,
): people_v1.People {
    const auth = createOAuthClient();
    auth.setCredentials({
        access_token: accessToken,
        refresh_token: refreshToken
    });
    if (onTokens) {
        auth.on('tokens', (tokens) => {
            Promise.resolve(onTokens(tokens)).catch((err) =>
                console.error('Failed to persist refreshed People API OAuth tokens:', err),
            );
        });
    }
    return google.people({ version: 'v1', auth });
}

// Create a new contact
export async function createContact(
    accessToken: string,
    refreshToken: string | undefined,
    contactData: {
        givenName: string;
        familyName: string;
        email?: string;
        phoneNumber?: string;
    },
    onTokens?: (tokens: { access_token?: string | null; refresh_token?: string | null }) => void | Promise<void>,
) {
    try {
        const people = createPeopleClient(accessToken, refreshToken, onTokens);

        const resource: people_v1.Schema$Person = {
            names: [{ givenName: contactData.givenName, familyName: contactData.familyName }],
        };

        if (contactData.email) {
            resource.emailAddresses = [{ value: contactData.email }];
        }

        if (contactData.phoneNumber) {
            resource.phoneNumbers = [{ value: contactData.phoneNumber }];
        }

        const response = await people.people.createContact({
            requestBody: resource
        });

        return response.data;
    } catch (error) {
        console.error('Error creating contact:', error);
        // Don't throw, just log. We don't want to fail the webhook just because contact sync failed.
        return null;
    }
}

// Search for existing contact by email
export async function searchContact(
    accessToken: string,
    refreshToken: string | undefined,
    email: string,
    onTokens?: (tokens: { access_token?: string | null; refresh_token?: string | null }) => void | Promise<void>,
) {
    try {
        const people = createPeopleClient(accessToken, refreshToken, onTokens);

        const response = await people.people.searchContacts({
            query: email,
            readMask: 'names,emailAddresses,phoneNumbers',
        });

        if (response.data.results && response.data.results.length > 0) {
            // Return the first match
            return response.data.results[0].person;
        }

        return null;
    } catch (error) {
        console.error('Error searching contact:', error);
        return null;
    }
}
