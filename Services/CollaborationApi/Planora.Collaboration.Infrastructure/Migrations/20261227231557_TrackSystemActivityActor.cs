using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Planora.Collaboration.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class TrackSystemActivityActor : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<Guid>(
                name: "SystemActorId",
                schema: "collaboration",
                table: "comments",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "SystemActorNameLength",
                schema: "collaboration",
                table: "comments",
                type: "integer",
                nullable: true);

            migrationBuilder.CreateIndex(
                name: "IX_comments_SystemActorId",
                schema: "collaboration",
                table: "comments",
                column: "SystemActorId",
                filter: "\"SystemActorId\" IS NOT NULL");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // Dropping a live association would make future erasure ambiguous.
            migrationBuilder.Sql("""
                LOCK TABLE collaboration.comments IN ACCESS EXCLUSIVE MODE;
                DO $guard$
                BEGIN
                    IF EXISTS (SELECT 1 FROM collaboration.comments
                               WHERE "SystemActorId" IS NOT NULL OR "SystemActorNameLength" IS NOT NULL) THEN
                        RAISE EXCEPTION 'Cannot remove system actor links while activity still refers to accounts'
                            USING ERRCODE = '23514';
                    END IF;
                END
                $guard$;
                """);

            migrationBuilder.DropIndex(
                name: "IX_comments_SystemActorId",
                schema: "collaboration",
                table: "comments");

            migrationBuilder.DropColumn(
                name: "SystemActorId",
                schema: "collaboration",
                table: "comments");

            migrationBuilder.DropColumn(
                name: "SystemActorNameLength",
                schema: "collaboration",
                table: "comments");
        }
    }
}
