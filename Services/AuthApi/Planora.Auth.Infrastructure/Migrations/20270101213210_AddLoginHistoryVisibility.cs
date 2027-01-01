using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Planora.Auth.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddLoginHistoryVisibility : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<DateTime>(
                name: "LoginHistoryClearedThrough",
                table: "Users",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "LoginHistoryClearedThroughId",
                table: "Users",
                type: "uuid",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                LOCK TABLE "Users" IN ACCESS EXCLUSIVE MODE;
                DO $$
                BEGIN
                    IF EXISTS (SELECT 1 FROM "Users" WHERE "LoginHistoryClearedThrough" IS NOT NULL
                                OR "LoginHistoryClearedThroughId" IS NOT NULL) THEN
                        RAISE EXCEPTION 'Cannot remove sign-in history visibility choices';
                    END IF;
                END $$;
                """);

            migrationBuilder.DropColumn(
                name: "LoginHistoryClearedThrough",
                table: "Users");

            migrationBuilder.DropColumn(
                name: "LoginHistoryClearedThroughId",
                table: "Users");
        }
    }
}
