using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Planora.Collaboration.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AttributeDotComments : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<Guid>(
                name: "DotRequestId",
                schema: "collaboration",
                table: "comments",
                type: "uuid",
                nullable: true);

            migrationBuilder.CreateIndex(
                name: "IX_comments_DotRequestId",
                schema: "collaboration",
                table: "comments",
                column: "DotRequestId",
                unique: true,
                filter: "\"DotRequestId\" IS NOT NULL");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                LOCK TABLE collaboration.comments IN ACCESS EXCLUSIVE MODE;
                DO $$
                BEGIN
                    IF EXISTS (SELECT 1 FROM collaboration.comments WHERE "DotRequestId" IS NOT NULL) THEN
                        RAISE EXCEPTION 'Cannot remove verified agent attribution' USING ERRCODE = '23514';
                    END IF;
                END $$;
                """);

            migrationBuilder.DropIndex(
                name: "IX_comments_DotRequestId",
                schema: "collaboration",
                table: "comments");

            migrationBuilder.DropColumn(
                name: "DotRequestId",
                schema: "collaboration",
                table: "comments");
        }
    }
}
