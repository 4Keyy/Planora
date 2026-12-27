using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Planora.Realtime.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class TrackNotificationSubtask : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<Guid>(
                name: "SourceSubtaskId",
                table: "Notifications",
                type: "uuid",
                nullable: true);

            migrationBuilder.CreateIndex(
                name: "IX_Notifications_TaskId_SourceSubtaskId",
                table: "Notifications",
                columns: new[] { "TaskId", "SourceSubtaskId" },
                filter: "\"SourceSubtaskId\" IS NOT NULL");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // Older consumers cannot preserve child links or honor child deletion markers.
            migrationBuilder.Sql("""
                LOCK TABLE "NotificationDeletions", "Notifications" IN ACCESS EXCLUSIVE MODE;
                DO $guard$
                BEGIN
                    IF EXISTS (SELECT 1 FROM "Notifications" WHERE "SourceSubtaskId" IS NOT NULL)
                       OR EXISTS (SELECT 1 FROM "NotificationDeletions" WHERE "Scope" = 3) THEN
                        RAISE EXCEPTION 'Cannot remove subtask identity while links or deletion markers exist'
                            USING ERRCODE = '23514';
                    END IF;
                END
                $guard$;
                """);

            migrationBuilder.DropIndex(
                name: "IX_Notifications_TaskId_SourceSubtaskId",
                table: "Notifications");

            migrationBuilder.DropColumn(
                name: "SourceSubtaskId",
                table: "Notifications");
        }
    }
}
