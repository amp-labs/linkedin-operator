import { NextResponse } from "next/server";
import { createClient } from '@supabase/supabase-js';
import axios from 'axios'; 

const supabase = createClient(
  process.env.SUPABASE_URL!,
  process.env.SUPABASE_KEY!
);

const AMP_PROXY_BASE_URL = "https://proxy.withampersand.com";

export async function GET() {
  try {
    // Fetch unsynced connections from Supabase
    const { data: unsyncedConnections, error } = await supabase
      .from('connections')
      .select('*')
      .is('sync_status', null);

    if (error) {
      console.error('Error fetching unsynced connections:', error);
      return NextResponse.json(
        { error: 'Failed to fetch unsynced connections' },
        { status: 500 }
      );
    }

    if (!unsyncedConnections || unsyncedConnections.length === 0) {
      return NextResponse.json({ message: 'No connections to sync' });
    }

    const results = [];
    
    // Process each connection
    for (const connection of unsyncedConnections) {
      try {
        // Create contact in HubSpot through Ampersand proxy
        const response = await axios.post(
          `${AMP_PROXY_BASE_URL}/crm/v3/objects/contacts`,
          {
            properties: {
              firstname: connection.name.split(' ')[0],
              lastname: connection.name.split(' ').slice(1).join(' '),
              linkedin_bio: connection.bio,
              linkedin_url: connection.profile_url,
              // Add any additional properties from connection.additional_data if needed
            },
          },
          {
            headers: {
              'Content-Type': 'application/json',
              'x-api-key': `${process.env.AMP_API_KEY}`,
              'x-amp-proxy-version': 1,
              'x-amp-project-id': `${process.env.AMP_PROJECT_ID}`,
              'x-amp-installation-id': `${process.env.AMP_HUBSPOT_INSTALLATION_ID}`,
            },
          }
        );

        const hubspotContact = response.data;

        // Update sync status in Supabase
        const { error: updateError } = await supabase
          .from('connections')
          .update({ 
            sync_status: 'synced',
            hubspot_id: hubspotContact.id,
            synced_at: new Date().toISOString()
          })
          .eq('id', connection.id);

        if (updateError) {
          console.error('Error updating sync status:', updateError);
          results.push({
            connection_id: connection.id,
            status: 'error',
            error: updateError.message
          });
          continue;
        }

        results.push({
          connection_id: connection.id,
          status: 'success',
          hubspot_id: hubspotContact.id
        });

      } catch (error: any) {
        console.error('Error syncing contact:', error);
        results.push({
          connection_id: connection.id,
          status: 'error',
          error: error.message
        });
      }
    }

    return NextResponse.json({
      success: true,
      results,
      total_processed: unsyncedConnections.length,
      successful_syncs: results.filter(r => r.status === 'success').length
    });

  } catch (error: any) {
    console.error('Error in sync endpoint:', error);
    return NextResponse.json(
      { success: false, error: error.message },
      { status: 500 }
    );
  }
} 