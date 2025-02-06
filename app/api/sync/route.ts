import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import axios from "axios";

const supabase = createClient(
  process.env.SUPABASE_URL!,
  process.env.SUPABASE_KEY!
);

const AMP_WRITE_BASE_URL = "https://write.withampersand.com";

export async function GET() {
  try {
    // Fetch unsynced connections from Supabase
    const { data: unsyncedConnections, error } = await supabase
      .from("connections")
      .select("*")
      .is("sync_status", null);

    if (error) {
      console.error("Error fetching unsynced connections:", error);
      return NextResponse.json(
        { error: "Failed to fetch unsynced connections" },
        { status: 500 }
      );
    }

    if (!unsyncedConnections || unsyncedConnections.length === 0) {
      return NextResponse.json({ message: "No connections to sync" });
    }

    const results = [];
    // Process each unsynced connection
    for (const connection of unsyncedConnections) {
      try {
        // Create contact in HubSpot through Ampersand write
        const URL = `${AMP_WRITE_BASE_URL}/v1/projects/${process.env.NEXT_PUBLIC_AMPERAND_PROJECT_ID}/integrations/${process.env.NEXT_PUBLIC_AMPERAND_HUBSPOT_INTEGRATION_ID}/objects/contact`;
        const response = await axios.post(
          URL,
          {
            groupRef: process.env.NEXT_PUBLIC_AMPERAND_GROUP_REF,
            type: "create",
            record: {
              firstname: connection.name.split(" ")[0],
              lastname: connection.name.split(" ").slice(1).join(" "),
              website: connection.profile_url,
              jobtitle: connection.bio || "",
            },
          },
          {
            headers: {
              "Content-Type": "application/json",
              "x-api-key": `${process.env.NEXT_PUBLIC_AMPERAND_API_KEY}`,
            },
          }
        );

        const hubspotContact = response.data;

        // Update sync status in Supabase
        const { error: updateError } = await supabase
          .from("connections")
          .update({
            sync_status: "synced",
            hubspot_id: hubspotContact.id,
            synced_at: new Date().toISOString(),
          })
          .eq("id", connection.id);

        if (updateError) {
          console.error("Error updating sync status:", updateError);
          results.push({
            connection_id: connection.id,
            status: "error",
            error: updateError.message,
          });
          continue;
        }

        results.push({
          connection_id: connection.id,
          status: "success",
          hubspot_id: hubspotContact.id,
        });

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      } catch (error: any) {
        console.error("Error syncing contact:", error?.response?.data);
        results.push({
          connection_id: connection.id,
          status: "error",
          error: error.message,
        });
      }
    }

    return NextResponse.json({
      success: true,
      results,
      total_processed: unsyncedConnections.length,
      successful_syncs: results.filter((r) => r.status === "success").length,
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } catch (error: any) {
    console.error("Error in sync endpoint:", error);
    return NextResponse.json(
      { success: false, error: error.message },
      { status: 500 }
    );
  }
}
