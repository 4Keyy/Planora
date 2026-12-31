using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Planora.Auth.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddFriendshipAccessEpoch : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<Guid>(
                name: "AccessEpoch",
                table: "Friendships",
                type: "uuid",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            throw new NotSupportedException(
                "Removing friendship access epochs could reactivate earlier grants. Use a coordinated privacy-preserving recovery plan.");
        }
    }
}
