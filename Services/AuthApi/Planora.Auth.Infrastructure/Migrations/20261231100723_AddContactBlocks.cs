using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Planora.Auth.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddContactBlocks : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "ContactBlocks",
                columns: table => new
                {
                    OwnerId = table.Column<Guid>(type: "uuid", nullable: false),
                    TargetId = table.Column<Guid>(type: "uuid", nullable: false),
                    BlockedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ContactBlocks", x => new { x.OwnerId, x.TargetId });
                    table.CheckConstraint("CK_ContactBlocks_NotSelf", "\"OwnerId\" <> \"TargetId\"");
                    table.ForeignKey(
                        name: "FK_ContactBlocks_Users_OwnerId",
                        column: x => x.OwnerId,
                        principalTable: "Users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_ContactBlocks_Users_TargetId",
                        column: x => x.TargetId,
                        principalTable: "Users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_ContactBlocks_TargetId",
                table: "ContactBlocks",
                column: "TargetId");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                LOCK TABLE "ContactBlocks" IN ACCESS EXCLUSIVE MODE;
                DO $$
                BEGIN
                    IF EXISTS (SELECT 1 FROM "ContactBlocks") THEN
                        RAISE EXCEPTION 'Cannot remove active contact blocks';
                    END IF;
                END $$;
                """);
            migrationBuilder.DropTable(name: "ContactBlocks");
        }
    }
}
